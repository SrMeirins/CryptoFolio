import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { db } from '../../db/client';
import { estadoRecalculo } from '../../modules/fifo/recalculo';
import { longText, sendZodError, shortText, walletIdParamSchema, WALLET_KINDS } from './shared';
import { diagnosticar } from '../../modules/walletSync/diagnostico';
import { esNombreRepetido, mensajeNombreRepetido, nombreOcupadoPor } from '../../modules/wallets/nombres';

const router = Router();

// El nombre sin espacios en los extremos (#722): «Ledger » no se distingue de «Ledger».
const walletCreateBodySchema = z.object({
  name:  shortText('name').trim().min(1, 'name es requerido'),
  type:  z.enum(WALLET_KINDS, { error: `type debe ser uno de: ${WALLET_KINDS.join(', ')}` }),
  color: shortText('color').regex(/^#[0-9a-fA-F]{6}$/, 'color debe ser un color hexadecimal #RRGGBB').nullish(),
  notes: longText('notes').nullish(),
});

// Edición (#448): solo se tocan los campos enviados. Antes, editar nombre y
// color sin enviar las notas las borraba. `type` ya se puede cambiar.
const walletUpdateBodySchema = z.object({
  name:  shortText('name').trim().min(1, 'name es requerido'),
  type:  z.enum(WALLET_KINDS, { error: `type debe ser uno de: ${WALLET_KINDS.join(', ')}` }).optional(),
  color: shortText('color').regex(/^#[0-9a-fA-F]{6}$/, 'color debe ser un color hexadecimal #RRGGBB').optional(),
  notes: longText('notes').nullish(),
});

interface DetalleSync { asset: string; onchain_balance: string | number | null; expected_balance: string | number; status: 'ok' | 'discrepancy' | 'error'; error: string | null }
interface DireccionFila { network_name: string | null; custom_network: string | null; sync_details: DetalleSync[] }

function conDiagnosticos<T extends { addresses: DireccionFila[] }>(w: T): T {
  return {
    ...w,
    addresses: w.addresses.map(a => ({
      ...a,
      sync_details: a.sync_details.map(d => ({
        ...d,
        diagnostico: diagnosticar({
          asset: d.asset, status: d.status, error: d.error,
          onchain: d.onchain_balance === null ? null : Number(d.onchain_balance),
          expected: Number(d.expected_balance), network: a.network_name ?? a.custom_network,
        }),
      })),
    })),
  };
}

// ── GET /api/wallets ───────────────────────────────────────────────────────
router.get('/', async (_req: Request, res: Response) => {
  const wallets = await db.query(`
    SELECT
      w.id, w.name, w.type, w.is_system, w.is_default, w.color, w.notes, w.created_at,
      COALESCE(
        json_agg(
          json_build_object(
            'id',                  wa.id,
            'network_id',          wa.network_id,
            'network_name',        n.name,
            'network_native_asset', n.native_asset,
            'explorer_url',        COALESCE(wa.custom_explorer_url, n.explorer_url),
            'custom_network',      wa.custom_network,
            'address',             wa.address,
            'last_sync_at',        wa.last_sync_at,
            'last_known_balance',  wa.last_known_balance,
            'sync_status', (
              SELECT CASE
                WHEN bool_or(status = 'discrepancy') THEN 'discrepancy'
                WHEN bool_or(status = 'error') THEN 'error'
                WHEN COUNT(*) > 0 THEN 'ok'
                ELSE 'pending'
              END
              FROM (
                SELECT DISTINCT ON (asset) asset, status
                FROM balance_sync_log
                WHERE wallet_address_id = wa.id
                ORDER BY asset, checked_at DESC
              ) latest
            ),
            'sync_details', (
              SELECT COALESCE(json_agg(json_build_object(
                'asset', asset, 'onchain_balance', onchain_balance,
                'expected_balance', expected_balance, 'checked_at', checked_at, 'status', status, 'error', error
              )), '[]')
              FROM (
                SELECT DISTINCT ON (asset) asset, onchain_balance, expected_balance, checked_at, status, error
                FROM balance_sync_log
                WHERE wallet_address_id = wa.id
                ORDER BY asset, checked_at DESC
              ) latest
            )
          ) ORDER BY n.name
        ) FILTER (WHERE wa.id IS NOT NULL),
        '[]'
      ) AS addresses
    FROM wallets w
    LEFT JOIN wallet_addresses wa ON wa.wallet_id = w.id
    LEFT JOIN networks n ON n.id = wa.network_id
    WHERE
      -- Exchanges (sub-cuentas de Binance) siempre visibles
      w.type = 'exchange'
      -- Wallets propias del usuario (no son del sistema)
      OR w.is_system = FALSE
    GROUP BY w.id
    ORDER BY w.is_system DESC, w.created_at ASC
  `);
  // Cada comprobación con su diagnóstico: qué significa y qué hacer (#336).
  res.json(wallets.rows.map(conDiagnosticos));
});

// ── GET /api/wallets/summary ───────────────────────────────────────────────
// Uso de cada wallet para Ajustes (#448): operaciones en las que participa,
// como origen o destino, y la fecha de la última. El valor lo calcula el
// frontend con los mismos lotes y precios que Portfolio, para que coincida.
router.get('/summary', async (_req: Request, res: Response) => {
  const { rows } = await db.query(`
    SELECT w.id AS wallet_id,
           COUNT(t.id)::int AS operations,
           MAX(t.timestamp) AS last_activity
    FROM wallets w
    LEFT JOIN transactions t ON t.wallet_id = w.id OR t.destination_wallet_id = w.id
    GROUP BY w.id
  `);
  res.json(rows);
});

// ── POST /api/wallets ──────────────────────────────────────────────────────
router.post('/', async (req: Request, res: Response) => {
  const validation = walletCreateBodySchema.safeParse(req.body);
  if (!validation.success) {
    sendZodError(res, validation.error);
    return;
  }
  const { name, type, color, notes } = validation.data;

  // Sin distinguir mayúsculas (#722): «aud ledger» choca con «AUD Ledger».
  const ocupado = await nombreOcupadoPor(db, name);
  if (ocupado !== null) {
    res.status(409).json({ error: mensajeNombreRepetido(ocupado) });
    return;
  }
  try {
    const result = await db.query(
      `INSERT INTO wallets (name, type, color, notes)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [name, type, color ?? '#6366f1', notes ?? null]
    );
    res.status(201).json(result.rows[0]);
  } catch (e) {
    // Otra alta con el mismo nombre entre la comprobación y el INSERT.
    if (!esNombreRepetido(e)) throw e;
    res.status(409).json({ error: mensajeNombreRepetido((await nombreOcupadoPor(db, name)) ?? name) });
  }
});

// ── PUT /api/wallets/:id ───────────────────────────────────────────────────
router.put('/:id', async (req: Request, res: Response) => {
  const paramsValidation = walletIdParamSchema.safeParse(req.params);
  if (!paramsValidation.success) {
    sendZodError(res, paramsValidation.error);
    return;
  }
  const bodyValidation = walletUpdateBodySchema.safeParse(req.body);
  if (!bodyValidation.success) {
    sendZodError(res, bodyValidation.error);
    return;
  }
  const { id } = paramsValidation.data;
  const { name, type, color, notes } = bodyValidation.data;

  const wallet = await db.query('SELECT name, is_system, color FROM wallets WHERE id = $1', [id]);
  if (wallet.rows.length === 0) {
    res.status(404).json({ error: 'Wallet no encontrada' });
    return;
  }
  // Las wallets del sistema (sub-cuentas de exchange) no cambian de tipo.
  if (type !== undefined && wallet.rows[0].is_system) {
    res.status(403).json({ error: 'No se puede cambiar el tipo de una wallet del sistema' });
    return;
  }
  // Ni de color: llevan el de la marca de su exchange (#525).
  if (color && wallet.rows[0].is_system && color.toLowerCase() !== String(wallet.rows[0].color).toLowerCase()) {
    res.status(403).json({ error: 'El color de una wallet del sistema es el de su exchange y no se puede cambiar' });
    return;
  }

  // Sin distinguir mayúsculas (#722), salvo consigo misma: «Ledger» puede pasar a «LEDGER».
  const ocupado = await nombreOcupadoPor(db, name, id);
  if (ocupado !== null) {
    res.status(409).json({ error: mensajeNombreRepetido(ocupado) });
    return;
  }

  try {
    await db.transaction(async (client) => {
      // Lista cerrada de columnas: los campos ausentes se conservan; notes: null las vacía.
      await client.query(
        `UPDATE wallets SET
           name  = $1,
           type  = COALESCE($2, type),
           color = COALESCE($3, color),
           notes = CASE WHEN $4::boolean THEN $5 ELSE notes END
         WHERE id = $6`,
        // En las del sistema el color no se escribe nunca (es el de su exchange).
        [name, type ?? null, wallet.rows[0].is_system ? null : color ?? null, notes !== undefined, notes ?? null, id]
      );
      // Con un nombre nuevo, el aviso de que se renombró sola deja de tener sentido (#722).
      if (name !== wallet.rows[0].name) await client.query('DELETE FROM wallets_renombradas WHERE wallet_id = $1', [id]);
    });
  } catch (e) {
    if (!esNombreRepetido(e)) throw e;
    res.status(409).json({ error: mensajeNombreRepetido((await nombreOcupadoPor(db, name, id)) ?? name) });
    return;
  }
  res.json({ success: true });
});

// ── DELETE /api/wallets/:id ────────────────────────────────────────────────
router.delete('/:id', async (req: Request, res: Response) => {
  const paramsValidation = walletIdParamSchema.safeParse(req.params);
  if (!paramsValidation.success) {
    sendZodError(res, paramsValidation.error);
    return;
  }
  const { id } = paramsValidation.data;

  const wallet = await db.query('SELECT is_system FROM wallets WHERE id = $1', [id]);
  if (wallet.rows.length === 0) {
    res.status(404).json({ error: 'Wallet no encontrada' });
    return;
  }
  if (wallet.rows[0].is_system) {
    res.status(403).json({ error: 'No se puede borrar una wallet del sistema' });
    return;
  }

  // Con operaciones (como origen o destino) no se borra: se dice cuántas (#711).
  // El mismo recuento que /summary, para que coincida con la tarjeta.
  const { rows: [{ operations }] } = await db.query(
    'SELECT COUNT(*)::int AS operations FROM transactions WHERE wallet_id = $1 OR destination_wallet_id = $1',
    [id]
  );
  if (operations > 0) {
    const error = operations === 1
      ? 'Tiene 1 operación: reasígnala o bórrala antes'
      : `Tiene ${operations.toLocaleString('es-ES', { useGrouping: 'always' })} operaciones: reasígnalas o bórralas antes`;
    res.status(409).json({ error, operations });
    return;
  }

  try {
    await db.query('DELETE FROM wallets WHERE id = $1', [id]);
  } catch (e) {
    // 23503: otra referencia lo impide (lotes sin recalcular, o una operación
    // creada entre el recuento y el borrado).
    if ((e as { code?: string }).code !== '23503') throw e;
    // Tras borrar sus operaciones, los lotes se rehacen en segundo plano (#713).
    const enCurso = (await estadoRecalculo()).estado === 'en-curso';
    res.status(409).json({ error: enCurso
      ? 'Se están recalculando las cifras tras borrar sus operaciones: vuelve a intentarlo cuando termine'
      : 'La wallet tiene datos asociados: ejecuta el FIFO en Ajustes, Datos, Mantenimiento y vuelve a intentarlo' });
    return;
  }
  res.status(204).end();
});

export default router;
