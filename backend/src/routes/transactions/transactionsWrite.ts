import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { db } from '../../db/client';
import {
  transactionFieldsSchema, transactionUpdateSchema, sendZodError,
  responderRecalculando, transactionIdSchema, type TransactionFields, registrarFalloFifo,
} from './transactionsShared';
import { programarRecalculo } from '../../modules/fifo/recalculo';
import { conRecalculo, intentarBloquearMotor, RecalculoFallido } from '../../modules/fifo/engine';
import { marcarRecalculoPendiente } from '../../modules/fifo/recalculoPendiente';
import { CABECERA_IDEMPOTENCIA, claveValida, conIdempotencia, huellaDe, type Respuesta } from './idempotencia';
import { ActivoEnConflicto } from '../../modules/prices/catalogoCoinGecko';
import { recordarCoinGeckoId } from '../../modules/prices/coingeckoIds';
import { prepararOperacion, escribirOperacion, validarAltaManual } from './transactionsInsert';
import { ajusteDestino, DestinoInvalido, destinoSchema, escribirDestino, validarDestinosPropios, walletExterna } from '../../modules/csv/retiradas/asignarDestino';
import { requestLivePriceResync } from '../../modules/prices/liveFeed';

const router = Router();

/**
 * Crea (`editId` null) o actualiza una operación manual. Responde 400 si no se
 * puede guardar, 404 si la que se edita no existe y 409 si el activo del
 * catálogo choca con otro del mismo símbolo; si no, responde sin esperar al
 * recálculo del FIFO, que queda programado (#713).
 */
async function guardarOperacion(data: TransactionFields, editId: string | null, contexto: string): Promise<Respuesta> {
  const invalida = await validarAltaManual(data);
  if (invalida) return { status: 400, body: { error: invalida } };
  const op = await prepararOperacion(data, editId);
  if ('error' in op) return { status: 400, body: { error: op.error } };
  let escrito: Awaited<ReturnType<typeof escribirOperacion>>;
  try {
    // El alta del activo del catálogo y la operación, en la misma transacción
    // (#551), con la marca de recálculo pendiente (#713).
    escrito = await db.transaction(async client => {
      const r = await escribirOperacion(client, op, editId);
      if (r.id !== null) await marcarRecalculoPendiente(client);
      return r;
    });
  } catch (e) {
    if (!(e instanceof ActivoEnConflicto)) throw e;
    return { status: 409, body: { error: `${e.message}. Elígelo de tu lista o cambia su id de CoinGecko en Ajustes, Activos.` } };
  }
  if (escrito.id === null) return { status: 404, body: { error: 'Transacción no encontrada' } };
  if (op.activoCatalogo && escrito.idCatalogoEscrito) recordarCoinGeckoId(op.fila.asset, op.activoCatalogo.id);

  // Un activo nuevo dado de alta por la transacción debe entrar en el feed en vivo (#149)
  requestLivePriceResync();
  void programarRecalculo(contexto);
  return { status: 200, body: { success: true, recalculando: true, id: escrito.id } };
}

// ── POST /api/transactions/manual ─────────────────────────────────────────
// Con la cabecera Idempotency-Key, reintentar el alta no la duplica (#713).
router.post('/manual', async (req: Request, res: Response) => {
  const clave = req.get(CABECERA_IDEMPOTENCIA);
  if (clave !== undefined && !claveValida(clave)) {
    res.status(400).json({ error: 'La clave de idempotencia no es válida' });
    return;
  }
  const validation = transactionFieldsSchema.safeParse(req.body);
  if (!validation.success) {
    sendZodError(res, validation.error);
    return;
  }
  const r = await conIdempotencia(clave, huellaDe(validation.data),
    () => guardarOperacion(validation.data, null, 'POST /api/transactions/manual'));
  res.status(r.status).json(r.body);
});

// ── PUT /api/transactions/:id (editar una transacción) ────────────────────
// Una importada guarda su original en la primera edición (#378).
router.put('/:id', async (req: Request, res: Response) => {
  const idCheck = transactionIdSchema.safeParse(req.params.id);
  if (!idCheck.success) { sendZodError(res, idCheck.error); return; }

  const validation = transactionUpdateSchema.safeParse(req.body);
  if (!validation.success) {
    sendZodError(res, validation.error);
    return;
  }
  const existe = await db.query('SELECT id FROM transactions WHERE id = $1', [idCheck.data]);
  if (existe.rows.length === 0) {
    res.status(404).json({ error: 'Transacción no encontrada' });
    return;
  }
  const r = await guardarOperacion(validation.data, idCheck.data, 'PUT /api/transactions/:id');
  res.status(r.status).json(r.body);
});

// ── PATCH /api/transactions/:id/perdida-justificada ───────────────────────
// Marca una pérdida (LOST) como justificada (#708): solo así computa como
// pérdida patrimonial (art. 33.5.a LIRPF). Es una anotación del usuario, no un
// cambio del dato importado. Cambio y recálculo en la misma transacción
// (#703): si el FIFO falla, la marca no se guarda.
const perdidaJustificadaSchema = z.object({ justificada: z.boolean({ error: 'justificada debe ser true o false' }) }).strict();

router.patch('/:id/perdida-justificada', async (req: Request, res: Response) => {
  const idCheck = transactionIdSchema.safeParse(req.params.id);
  if (!idCheck.success) { sendZodError(res, idCheck.error); return; }
  const body = perdidaJustificadaSchema.safeParse(req.body);
  if (!body.success) { sendZodError(res, body.error); return; }

  try {
    // Un único UPDATE condicionado a LOST, dentro de la transacción del
    // recálculo: sin una lectura previa que otra petición pueda adelantar.
    // Si no toca ninguna fila no se recalcula y se dice por qué.
    const { valor, fifo } = await conRecalculo(async client => {
      const r = await client.query(
        `UPDATE transactions SET perdida_justificada = $2, updated_at = NOW() WHERE id = $1 AND operation_type = 'LOST'`,
        [idCheck.data, body.data.justificada]);
      if (r.rowCount) return 'ok' as const;
      const existe = await client.query('SELECT 1 FROM transactions WHERE id = $1', [idCheck.data]);
      return existe.rows.length === 0 ? 'no-existe' as const : 'no-lost' as const;
    }, async v => v === 'ok');
    if (valor === 'no-existe') { res.status(404).json({ error: 'Transacción no encontrada' }); return; }
    if (valor === 'no-lost') { res.status(400).json({ error: 'Solo una pérdida se puede marcar como justificada' }); return; }
    res.json({ success: true, fifo });
  } catch (err) {
    if (!(err instanceof RecalculoFallido)) throw err;
    registrarFalloFifo('PATCH /api/transactions/:id/perdida-justificada', err);
    res.json({ success: false, fifo: null, fifoError: 'No se ha guardado: el FIFO no se pudo recalcular. Inténtalo de nuevo o ejecuta el FIFO en Ajustes, Datos, Mantenimiento.' });
  }
});

// ── PATCH /api/transactions/:id/destino ───────────────────────────────────
// Asigna el destino de un retiro pendiente (#724) desde su panel del Historial,
// con las mismas opciones que la revisión de retiros de la importación. Cambio y
// recálculo en la misma transacción (#703).
const destinoRetiroSchema = z.object({ destino: destinoSchema }).strict();

router.patch('/:id/destino', async (req: Request, res: Response) => {
  const idCheck = transactionIdSchema.safeParse(req.params.id);
  if (!idCheck.success) { sendZodError(res, idCheck.error); return; }
  const body = destinoRetiroSchema.safeParse(req.body);
  if (!body.success) { sendZodError(res, body.error); return; }

  try {
    const { valor, fifo } = await conRecalculo(async client => {
      const fila = await client.query(
        `SELECT operation_type, destination_pending, wallet_id FROM transactions WHERE id = $1 FOR UPDATE`, [idCheck.data]);
      if (fila.rows.length === 0) return 'no-existe' as const;
      if (fila.rows[0].operation_type !== 'WITHDRAW' || !fila.rows[0].destination_pending) return 'no-pendiente' as const;
      // Un retiro no puede tener como destino su propia wallet de origen.
      if (body.data.destino === fila.rows[0].wallet_id) return 'mismo-origen' as const;
      // Sin la wallet «Wallets externas» el retiro seguiría pendiente: no se escribe nada.
      const externa = await walletExterna(client);
      if (body.data.destino === '__external__' && externa === null) return 'sin-externa' as const;
      try { await validarDestinosPropios(client, [body.data.destino]); }
      catch (e) { if (e instanceof DestinoInvalido) return 'destino-invalido' as const; throw e; }
      await escribirDestino(client, idCheck.data, body.data.destino, externa);
      return 'ok' as const;
    }, async v => v === 'ok', ajusteDestino(idCheck.data, body.data.destino,
      (await db.query(`SELECT id FROM wallets WHERE name = 'Wallets externas' LIMIT 1`)).rows[0]?.id ?? null));
    if (valor === 'no-existe') { res.status(404).json({ error: 'Transacción no encontrada' }); return; }
    if (valor === 'no-pendiente') { res.status(400).json({ error: 'Este retiro no está pendiente de destino' }); return; }
    if (valor === 'mismo-origen') { res.status(400).json({ error: 'El destino no puede ser la wallet de origen del retiro' }); return; }
    if (valor === 'sin-externa') { res.status(409).json({ error: 'No existe la wallet «Wallets externas»: créala en Ajustes, Wallets, o elige otra wallet de destino' }); return; }
    if (valor === 'destino-invalido') { res.status(400).json({ error: 'El destino no es una wallet propia' }); return; }
    res.json({ success: true, fifo });
  } catch (err) {
    if (!(err instanceof RecalculoFallido)) throw err;
    registrarFalloFifo('PATCH /api/transactions/:id/destino', err);
    res.json({ success: false, fifo: null, fifoError: 'No se ha guardado: el FIFO no se pudo recalcular. Inténtalo de nuevo o ejecuta el FIFO en Ajustes, Datos, Mantenimiento.' });
  }
});

// ── DELETE /api/transactions/:id ──────────────────────────────────────────
router.delete('/:id', async (req: Request, res: Response) => {
  const idCheck = transactionIdSchema.safeParse(req.params.id);
  if (!idCheck.success) { sendZodError(res, idCheck.error); return; }
  const id = idCheck.data;

  const tx = await db.query('SELECT manually_added FROM transactions WHERE id = $1', [id]);
  if (tx.rows.length === 0) {
    res.status(404).json({ error: 'Transacción no encontrada' });
    return;
  }
  if (!tx.rows[0].manually_added) {
    res.status(403).json({ error: 'Solo se pueden borrar transacciones manuales desde aquí.' });
    return;
  }

  // Quitar los lotes y consumos de la operación deja el FIFO a medias hasta
  // recalcular: el borrado deja la marca de pendiente en su misma transacción y
  // el recálculo va en segundo plano (#713). Si falla, el estado queda en
  // «fallido» con el botón de recalcular, nunca con cifras a medias (#703).
  const borrada = await db.transaction(async (client) => {
    // Un recálculo en marcha que ya leyó esta operación crearía lotes que la
    // referencian y el borrado chocaría con ellos. En lugar de esperarlo, se
    // rechaza al momento sin borrar nada; la interfaz desactiva el botón
    // mientras recalcula (#713). Con el bloqueo, el siguiente no empieza hasta
    // que este borrado termine.
    if (!(await intentarBloquearMotor(client))) return false;
    await client.query(
      `DELETE FROM fifo_lot_consumptions
       WHERE consuming_transaction_id = $1
          OR lot_id IN (SELECT id FROM fifo_lots WHERE open_transaction_id = $1)`,
      [id]
    );
    await client.query('DELETE FROM fifo_lots WHERE open_transaction_id = $1', [id]);
    await client.query('DELETE FROM transactions WHERE id = $1', [id]);
    await marcarRecalculoPendiente(client);
    return true;
  });
  if (!borrada) {
    res.status(409).json({ error: 'Hay un recálculo en curso, inténtalo en unos segundos' });
    return;
  }
  responderRecalculando(res, 'DELETE /api/transactions/:id');
});

export default router;
