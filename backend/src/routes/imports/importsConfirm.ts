import { Router, Request, Response } from 'express';
import { Exchange } from '../../modules/csv/exchanges';
import {
  checkPreImportDepositGate, checkPendingDepositGate, splitDepositCosts,
  applyExistingDepositCostUpdates, importTransactionsPhase,
  fetchMissingHistoricalPrices, runFifoPhase, ProgressEmitter, FifoImportacionError,
} from '../../modules/csv/confirmImport';
import { archivosDe, desfasesElegidos, exchangesForzados, uploadCsv, parseWithdrawalDestinations, parseDepositCosts, retiradasDe, retiradasArchivosDe } from './importsValidation';
import { cargarAniosFiscales } from '../../modules/fiscal/carryforward';
import { estadoPreparacion } from '../../modules/pnl/pnlService';
import { enSegundoPlano } from '../../utils/enSegundoPlano';
import { verificarEnSegundoPlano } from '../../modules/walletSync/walletSync';
import { registrarRetiradas } from '../../modules/csv/retiradas/registro';
import { agruparAvisosFifo, impactoPorEjercicio, type ArchivoImportado } from '../../modules/csv/resumenImportacion';
import { localYearMonth } from '../../modules/time/localTime';
import { getAppTimezone } from '../../modules/time/appTimezone';
import { copiaPreviaImportacion, CopiaPreviaError } from '../../modules/backup/copiaPrevia';
import { db } from '../../db/client';
import { parseOperacionesResueltas, prepararResueltas, nuevoEstadoLote, agruparSinImportar, ResueltaInvalidaError, type ResueltasPreparadas } from '../../modules/csv/resueltas';
import { clavesDeLlegadas } from '../../modules/csv/llegadasEmparejadas';

const router = Router();

// POST /api/imports/confirm — Import + FIFO con SSE.
//
// Router delgado: transporte (SSE/multer/heartbeat) + orden de las fases.
// La lógica de negocio de cada fase (gates de depósitos, import, precios
// históricos, FIFO) vive en modules/csv/confirmImport.ts, fragmentada desde
// este mismo fichero (antes ~335 líneas mezclando ambas cosas).
//
// Lote (#326): varios archivos se importan uno tras otro, cada uno como su propia
// importación, y los precios históricos y el FIFO se ejecutan una sola vez al final.
router.post('/confirm', uploadCsv, async (req: Request, res: Response) => {
  const tz = await getAppTimezone(db);
  const archivos = archivosDe(req);
  if (archivos.length === 0) { res.status(400).json({ error: 'No se recibió ningún archivo' }); return; }
  let forzados: (Exchange | null)[];
  let desfases: (number | null)[];
  try {
    forzados = exchangesForzados(req.body, archivos.length);
    desfases = desfasesElegidos(req.body, archivos.length);
  } catch (e) { res.status(400).json({ error: (e as Error).message }); return; }
  // Zona horaria de cada CSV de Binance (#599), la elegida en la vista previa; sin elegir, UTC.
  const lecturaDe = (i: number) => ({ desfaseHoras: desfases[i] ?? 0 });
  // En la confirmación el exchange llega siempre fijado desde la vista previa; sin él, Binance como antes.
  const exchangeDe = (i: number): Exchange => forzados[i] ?? 'binance';
  const lote = archivos.length > 1;

  // Configurar SSE. La cabecera CORS la pone el middleware global de app.ts
  // (buildCorsMiddleware, corre antes de llegar aquí) — no hace falta
  // replicarla a mano en este handler.
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  // compresion/express pueden exponer flush() en la respuesta; se tipa una sola vez.
  const flushable = res as Response & { flush?: () => void };

  const send: ProgressEmitter = (phase, message, progress, total, extra) => {
    const data = JSON.stringify({ phase, message, progress, total, ...extra });
    res.write(`data: ${data}\n\n`);
    flushable.flush?.();
  };

  // Keep-alive: durante la fase de precios el backend puede pasar más de un minuto
  // bloqueado en el backoff 429 de CoinGecko sin emitir datos. Un stream SSE en silencio
  // lo corta el proxy del dev (o el navegador) y el cliente lo reporta como "Error de
  // conexión" aunque el servidor siga trabajando. Este comentario SSE periódico mantiene
  // el socket vivo; el cliente ignora las líneas que no empiezan por "data: ".
  const heartbeat = setInterval(() => {
    try { res.write(': keepalive\n\n'); flushable.flush?.(); } catch { /* conexión ya cerrada */ }
  }, 10000);

  try {
    const withdrawalDestinations = parseWithdrawalDestinations(req.body.withdrawalDestinations);
    const depositCostsRaw = parseDepositCosts(req.body.depositCosts);

    // Todos los archivos pasan el gate de depósitos antes de importar ninguno.
    let totalParsed = 0;
    // Un depósito que es la llegada de un traspaso (con las filas de todo el lote y los
    // destinos elegidos) no abre lote y no necesita coste (#693): se calcula con todos los archivos.
    const lecturas = [];
    for (const [i, f] of archivos.entries()) lecturas.push(await checkPreImportDepositGate(exchangeDe(i), f.buffer, depositCostsRaw, lecturaDe(i), retiradasDe(req)));
    const exentos = lecturas.some(g => g.blocked)
      ? await clavesDeLlegadas(db, lecturas.flatMap(g => g.nuevas), withdrawalDestinations)
      : new Set<string>();
    const yaContados = new Set<string>();
    for (const [i, f] of archivos.entries()) {
      const g = lecturas[i];
      const faltan = g.faltan.filter(k => !exentos.has(k) && !yaContados.has(k));
      faltan.forEach(k => yaContados.add(k));
      const gate0 = { ...g, blocked: faltan.length > 0, missingCount: faltan.length };
      if (gate0.blocked) {
        send('error',
          `⛔ Revisión requerida${lote ? ` en «${f.originalname}»` : ''}: hay ${gate0.missingCount} depósito${gate0.missingCount > 1 ? 's' : ''} ` +
          `externo${gate0.missingCount > 1 ? 's' : ''} sin coste de adquisición. ` +
          `Vuelve al preview y asigna el coste en el panel de "Revisión obligatoria".`
        );
        res.end();
        return;
      }
      totalParsed += gate0.preparse.transactions.length;
    }

    // Lo catalogado en el asistente (#829): se valida todo antes de importar nada; si una fila
    // no es válida se rechaza con el motivo y no queda el lote a medias.
    const resueltas = parseOperacionesResueltas(req.body.resolvedOperations);
    const preparadas: ResueltasPreparadas[] = [];
    const estadoLote = nuevoEstadoLote();
    for (const [i, f] of archivos.entries()) {
      preparadas.push(await prepararResueltas(exchangeDe(i), f.buffer, lecturaDe(i), resueltas, estadoLote,
        (hechas, total) => send('importing', `Validando las operaciones catalogadas${lote ? ` de «${f.originalname}»` : ''}...`, hechas, total, { soloProgreso: true })));
    }
    // Las filas de un tipo catalogado que no se importan, un aviso por tipo y motivo (cada fila una vez).
    const sinImportar = agruparSinImportar(preparadas.flatMap(p => p.sinImportar));
    for (const a of sinImportar) send('importing', `⚠ ${a.mensaje}`);

    // Copia de seguridad previa (#550): antes de escribir nada, con todos los gates ya superados.
    const copia = await copiaPreviaImportacion();
    if (copia.estado === 'hecha') send('importing', 'Copia de seguridad previa hecha');
    else if (copia.estado === 'no-disponible') send('importing', 'No se ha hecho copia previa: este equipo no tiene copias configuradas');

    // FASE 1: Importar transacciones
    send('importing', `Importando ${totalParsed} transacciones${lote ? ` de ${archivos.length} archivos` : ''}...`, 0, totalParsed);

    const { existingDepositUpdates, newDepositCosts } = splitDepositCosts(depositCostsRaw);
    await applyExistingDepositCostUpdates(existingDepositUpdates);

    const retiradas = retiradasDe(req);
    const importados: ArchivoImportado[] = [];
    for (const [i, f] of archivos.entries()) {
      if (lote) send('importing', `Archivo ${i + 1} de ${archivos.length}: ${f.originalname}`);
      try {
        const r = await importTransactionsPhase(f.buffer, f.originalname, withdrawalDestinations, newDepositCosts, exchangeDe(i), send, retiradas, lecturaDe(i), preparadas[i]);
        importados.push({ importId: r.importId, archivo: f.originalname, exchange: exchangeDe(i), nuevas: r.newTransactions, duplicadas: r.duplicateRows, editadas_respetadas: r.editedKept, originales_completadas: r.originalRowsCompleted });
      } catch (e) {
        // En un lote, un archivo idéntico a uno ya importado se salta sin abortar el resto.
        if (lote && (e as Error).message.startsWith('Este CSV exacto ya fue importado')) {
          send('importing', `⚠ «${f.originalname}» ya estaba importado: se salta`);
          continue;
        }
        throw e;
      }
    }

    // Los historiales de retiradas quedan registrados como importación complementaria (#548),
    // todos en una misma transacción: si uno falla, no queda ninguno (#659).
    const archivosRetiradas = retiradasArchivosDe(req);
    const registro = await db.transaction(client => registrarRetiradas(client, archivosRetiradas));
    if (registro.registradas > 0) send('importing', `${registro.registradas} historial(es) de retiradas registrado(s)`);

    // FASE 2: Precios históricos
    const precios = await fetchMissingHistoricalPrices(send);

    // GATE: verificar que no haya depósitos externos sin coste antes de correr FIFO
    const gate1 = await checkPendingDepositGate();
    if (gate1.blocked) {
      send('error',
        `⛔ FIFO bloqueado: hay ${gate1.missingCount} depósito${gate1.missingCount > 1 ? 's' : ''} ` +
        `externo${gate1.missingCount > 1 ? 's' : ''} sin coste de adquisición. ` +
        `Revísalos en la sección de Importación antes de continuar.`
      );
      res.end();
      return;
    }

    // FASE 3: Motor FIFO, con el G/P de cada ejercicio antes y después para el resumen (#324)
    const anio = localYearMonth(tz).year;
    const antes = await cargarAniosFiscales(anio);
    const fifo = await runFifoPhase(send);
    const despues = await cargarAniosFiscales(anio);

    // Arranca ya la descarga de cierres para el dashboard (#334); no se espera.
    enSegundoPlano('IMPORT', estadoPreparacion);
    // Con los saldos ya recalculados, se verifican las direcciones on-chain (#336).
    verificarEnSegundoPlano();

    send('done', 'Proceso completado correctamente', undefined, undefined, {
      resumen: {
        importId: importados[0]?.importId ?? '',
        archivo: archivos.map(f => f.originalname).join(', '),
        archivos: importados,
        nuevas: importados.reduce((s, a) => s + a.nuevas, 0),
        duplicadas: importados.reduce((s, a) => s + a.duplicadas, 0),
        precios,
        avisos: agruparAvisosFifo(fifo.errors, fifo.warnings),
        ...(sinImportar.length > 0 ? { catalogadasSinImportar: sinImportar } : {}),
        impacto: impactoPorEjercicio(antes, despues),
      },
    });
  } catch (err) {
    if (err instanceof FifoImportacionError) send('error', err.message, undefined, undefined, { fifoFallido: true });
    else send('error', err instanceof CopiaPreviaError || err instanceof ResueltaInvalidaError ? err.message : `Error: ${(err as Error).message}`);
  } finally {
    clearInterval(heartbeat);
    res.end();
  }
});

export default router;
