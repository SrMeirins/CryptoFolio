import { Router, Request, Response } from 'express';
import { previewCsvFile } from '../../modules/csv/importer';
import { CABECERAS_ESPERADAS, detectarExchange, Exchange } from '../../modules/csv/exchanges';
import { combinarVistasPrevias, type VistaArchivo } from '../../modules/csv/lote';
import { compararCobertura } from '../../modules/csv/cobertura';
import { coberturaActual } from '../../modules/csv/coberturaDb';
import { sinLlegadasEmparejadas } from '../../modules/csv/llegadasEmparejadas';
import { db } from '../../db/client';
import { retirosExistentes } from '../../modules/csv/retiradas/existentes';
import { archivosDe, desfasesElegidos, exchangesForzados, retiradasDe, uploadCsv } from './importsValidation';

const router = Router();

// POST /api/imports/preview
//
// Uno o varios historiales de transacciones (#326). Cada archivo se detecta por
// sus cabeceras (#318) salvo que se fuerce su exchange, y las vistas previas se
// combinan en una sola revisión (repetidas entre archivos, depósitos sin repetir).
// Los mensajes reenviados al cliente son deliberadamente seguros y legibles.
router.post('/preview', uploadCsv, async (req: Request, res: Response) => {
  const archivos = archivosDe(req);
  // Solo historiales de retiradas también vale (#330): completan los retiros ya importados.
  if (archivos.length === 0 && retiradasDe(req).length === 0) { res.status(400).json({ error: 'No se recibió ningún archivo' }); return; }
  let forzados: (Exchange | null)[];
  let desfases: (number | null)[];
  try {
    forzados = exchangesForzados(req.body, archivos.length);
    desfases = desfasesElegidos(req.body, archivos.length);
  } catch (e) { res.status(400).json({ error: (e as Error).message }); return; }

  try {
    const retiradas = retiradasDe(req);
    const vistas: VistaArchivo[] = [];
    for (const [i, f] of archivos.entries()) {
      const deteccion = detectarExchange(f.buffer);
      const exchange: Exchange = forzados[i] ?? deteccion.exchange ?? 'binance';
      vistas.push({
        nombre: f.originalname, exchange,
        deteccion: { ...deteccion, reconocido: deteccion.exchange !== null },
        // Zona horaria elegida para un CSV de Binance (#599); sin elegir, UTC.
        resultado: await previewCsvFile(f.buffer, exchange, retiradas, { desfaseHoras: desfases[i] ?? 0 }),
      });
    }
    // Los depósitos que son la llegada de un traspaso no piden coste (#693).
    const lote = await sinLlegadasEmparejadas(combinarVistasPrevias(vistas), db);
    const primera = vistas[0];

    // Encaje del lote en la cobertura de cada exchange (#328): solo los archivos con novedades.
    const nuevos = lote.archivos.filter(a => a.estado === 'listo' && a.rango).map(a => ({
      exchange: a.exchange,
      rango: { importId: null, archivo: a.nombre, desde: a.rango!.from, hasta: a.rango!.to, transacciones: a.nuevas, nuevo: true },
    }));
    // Actividad mensual de las transacciones nuevas del lote, para la línea de tiempo.
    const porMes = new Map<string, number>();
    for (const t of lote.transactions) {
      if (!t.isNew) continue;
      const clave = `${lote.archivos[t.archivo].exchange}|${new Date(t.timestamp).toISOString().slice(0, 7)}`;
      porMes.set(clave, (porMes.get(clave) ?? 0) + 1);
    }
    const extraMeses = [...porMes].map(([k, n]) => ({ exchange: k.split('|')[0] as Exchange, mes: k.split('|')[1], n }));
    const { antes, despues } = await coberturaActual(nuevos, undefined, extraMeses);
    // Toda la cobertura (para una sola línea de tiempo con contexto); los cambios, solo de los exchanges del lote.
    const exchangesLote = new Set(nuevos.map(n => n.exchange));
    const encaje = {
      cobertura: nuevos.length > 0 ? despues : [],
      cambios: despues.filter(c => exchangesLote.has(c.exchange)).flatMap(c => compararCobertura(antes.get(c.exchange) ?? null, c)),
    };
    // Retiros ya importados que se pueden completar con estos archivos (#330).
    const existentes = await retirosExistentes(vistas.map((v, i) => ({ exchange: v.exchange, buffer: archivos[i].buffer })), retiradas);
    res.json({
      ...lote,
      encaje,
      existentes,
      exchange: primera?.exchange ?? 'binance',
      // Con un solo archivo se mantiene la detección de siempre (pantalla de formato no reconocido).
      ...(vistas.length === 1 ? { deteccion: { ...primera.deteccion, esperadas: CABECERAS_ESPERADAS } } : {}),
    });
  } catch (err) {
    res.status(422).json({ error: (err as Error).message });
  }
});

export default router;
