import type { PoolClient } from 'pg';
import { db } from '../../db/client';
import { bloquearMotor, conPrecios, ejecutarMotor, type AjustePrecarga } from './engine';
import type { TablaPrecios } from './preciosMotor';
import { agruparDeficits } from './avisoDeficit';
import type { EfectoDeficit } from './constants';

// Simulación del efecto fiscal de una operación nueva o editada (#551): se
// inserta en una transacción SQL, se ejecuta el motor FIFO real sobre todo el
// historial y se lee lo que ha generado esa operación; después se deshace todo.
// Así la estimación es, por construcción, la que dará el motor al guardar.

export interface ConsumoSimulado {
  loteAbiertoEn: string
  /** Parte sin lote computada con coste 0 (#709): no hay compra detrás y su fecha es la de la operación. */
  sinLote: boolean
  cantidad: number
  costeEur: number
  ingresosEur: number
  gananciaPerdidaEur: number
  tipoFiscal: string
}

export interface LoteSimulado {
  asset: string
  cantidad: number
  costeBaseEur: number
  precioUnidadEur: number
}

export interface EfectoSimulado {
  /** Ganancia o pérdida patrimonial de la operación (suma de sus consumos). Null si no consume lotes. */
  gananciaPerdidaEur: number | null
  /** Valor transmitido: solo los consumos con efecto fiscal, no los NONE (#828). */
  ingresosEur: number
  costeEur: number
  consumos: ConsumoSimulado[]
  lotesNuevos: LoteSimulado[]
  /**
   * Cantidad que faltaba en lotes al procesarla (déficit), sumada por activo
   * (#847): cuánto de ello no tiene efecto fiscal (el principal de una
   * devolución de margen) y qué se hizo con el resto (Ajustes, sección Fiscal).
   */
  faltantes: { asset: string; cantidad: number; sinEfecto: number; efecto: EfectoDeficit }[]
  errores: string[]
  /** Comisión que supera lo cobrado (#704): activo, día y exceso que suma a la pérdida. */
  comisionesMayores: { asset: string; fecha: string; excesoEur: number }[]
  /** Activos que se valoraron sin precio de mercado (#706), a 0 €. */
  sinPrecio: { asset: string; fecha: string }[]
}

class Deshacer extends Error {
  constructor(readonly efecto: EfectoSimulado) { super('deshacer simulación'); }
}

/** Una simulación más reciente ocupó su turno: su resultado ya no interesa. */
export class SimulacionSustituida extends Error {
  constructor() { super('simulación sustituida por otra más reciente'); }
}

/** Tope total de una simulación (SIMULACION_TOPE_MS lo cambia en los tests). */
export const TOPE_TOTAL_MS = 15_000;
const topeTotal = (): number => Number(process.env.SIMULACION_TOPE_MS) || TOPE_TOTAL_MS;

// Turno único: como mucho una simulación en marcha y otra esperando. Al teclear
// se piden varias seguidas y solo importa la última, así que la que esperaba se
// descarta. Evita que unas vistas previas ocupen varias conexiones del pool.
type Preparar = (client: PoolClient) => Promise<string>;
let ocupada = false;
let esperando: { preparar: Preparar; ajuste?: AjustePrecarga; resolver: (e: EfectoSimulado) => void; rechazar: (e: unknown) => void } | null = null;

function ejecutar(preparar: Preparar, ajuste?: AjustePrecarga): Promise<EfectoSimulado> {
  ocupada = true;
  return simularAhora(preparar, ajuste).finally(() => {
    const siguiente = esperando;
    esperando = null;
    if (!siguiente) { ocupada = false; return; }
    ejecutar(siguiente.preparar, siguiente.ajuste).then(siguiente.resolver, siguiente.rechazar);
  });
}

/**
 * @param preparar inserta la operación (o actualiza la original al editar) con el
 *   cliente de la transacción, y devuelve su id.
 * @param ajuste la misma operación aplicada a las de la precarga (#737), para
 *   que sus precios se pidan antes y el motor corra una sola vez.
 */
export function simularEfecto(preparar: Preparar, ajuste?: AjustePrecarga): Promise<EfectoSimulado> {
  if (!ocupada) return ejecutar(preparar, ajuste);
  esperando?.rechazar(new SimulacionSustituida());
  return new Promise((resolver, rechazar) => { esperando = { preparar, ajuste, resolver, rechazar }; });
}

/** La simulación no terminó dentro del tope total, contando la precarga de precios. */
export class SimulacionAgotada extends Error {
  constructor() { super('la simulación superó su tope de tiempo'); }
}

/**
 * Con los precios precargados fuera de la transacción (#737), incluidos los de
 * la operación simulada (`ajuste`). Si aun así falta alguno, se obtiene fuera y
 * la simulación se repite. El tope total cubre la precarga y la transacción.
 *
 * Pedir esos precios puede guardarlos en la caché de precios (price_cache,
 * price_momento), como cualquier consulta de precio: es caché, no historial, y
 * no se deshace con la simulación.
 */
async function simularAhora(preparar: Preparar, ajuste?: AjustePrecarga): Promise<EfectoSimulado> {
  const limite = Date.now() + topeTotal();
  let vencer: NodeJS.Timeout | undefined;
  const agotada = new Promise<never>((_, rechazar) => { vencer = setTimeout(() => rechazar(new SimulacionAgotada()), topeTotal()); });
  try {
    return await Promise.race([conPrecios((precios, ultimo) => simularConPrecios(preparar, precios, ultimo, limite), ajuste), agotada]);
  } finally {
    clearTimeout(vencer);
  }
}

async function simularConPrecios(preparar: Preparar, precios: TablaPrecios, ultimo: boolean, limite: number): Promise<EfectoSimulado> {
  try {
    await db.transaction(async client => {
      // Una simulación no debe encolarse detrás de una importación ni retener la conexión: si el motor
      // está ocupado o tarda demasiado, falla y el resumen avisa de que no pudo calcularlo.
      await client.query(`SET LOCAL lock_timeout = '3s'`);
      await client.query(`SET LOCAL statement_timeout = '10s'`);
      // statement_timeout es por sentencia: el tope total cancela la que esté en curso
      // al vencer, y después cada segundo, hasta que termina.
      // La cancelación sale por otra conexión y puede llegar tarde: solo actúa si ese pid sigue en
      // esta misma transacción (xact_start) y nunca después de que la simulación termine, para no
      // cancelar una consulta ajena cuando la conexión ya ha vuelto al pool.
      const { pid, inicio } = (await client.query('SELECT pg_backend_pid() AS pid, xact_start::text AS inicio FROM pg_stat_activity WHERE pid = pg_backend_pid()')).rows[0] as { pid: number; inicio: string };
      let terminada = false;
      const cancelar = () => {
        if (terminada) return;
        db.query(`SELECT pg_cancel_backend(pid) FROM pg_stat_activity WHERE pid = $1 AND xact_start = $2::timestamptz`, [pid, inicio]).catch(() => undefined);
      };
      let parar: NodeJS.Timeout | undefined = setTimeout(() => { cancelar(); parar = setInterval(cancelar, 1000); }, Math.max(0, limite - Date.now()));
      let efecto: EfectoSimulado;
      try {
        // El bloqueo del motor antes de escribir, como conRecalculo: escribir en transactions toma
        // la fila de versión (migración 044) y un recálculo que ya tiene el bloqueo la espera;
        // pedirlo después cerraría un interbloqueo. Con lock_timeout, si el motor está ocupado
        // falla la simulación (con aviso), no la escritura del usuario.
        await bloquearMotor(client);
        const id = await preparar(client);
        efecto = await leerEfecto(client, id, await ejecutarMotor(client, undefined, { precios, ultimo, bloqueado: true }));
      } finally {
        terminada = true;
        clearTimeout(parar);
        clearInterval(parar);
      }
      throw new Deshacer(efecto);
    });
  } catch (e) {
    if (e instanceof Deshacer) return e.efecto;
    throw e;
  }
  throw new Error('La simulación no se deshizo');
}

/** Lo que ha generado la operación `id` en esta ejecución del motor. */
async function leerEfecto(client: PoolClient, id: string, resultado: Awaited<ReturnType<typeof ejecutarMotor>>): Promise<EfectoSimulado> {
  const consumos = await client.query(
    `SELECT fl.opened_at, fl.por_deficit, c.quantity_consumed, c.cost_basis_consumed_eur, c.proceeds_eur,
            c.gain_loss_eur, c.fiscal_event_type
     FROM fifo_lot_consumptions c JOIN fifo_lots fl ON fl.id = c.lot_id
     WHERE c.consuming_transaction_id = $1
     ORDER BY fl.opened_at ASC`,
    [id],
  );
  const lotes = await client.query(
    `SELECT asset, quantity_original, cost_basis_eur, price_per_unit_eur
     FROM fifo_lots WHERE open_transaction_id = $1 AND NOT por_deficit`,
    [id],
  );
  const lista: ConsumoSimulado[] = consumos.rows.map(r => ({
    loteAbiertoEn: new Date(r.opened_at as string).toISOString(),
    sinLote: r.por_deficit === true,
    cantidad: Number(r.quantity_consumed),
    costeEur: Number(r.cost_basis_consumed_eur),
    ingresosEur: Number(r.proceeds_eur),
    gananciaPerdidaEur: Number(r.gain_loss_eur),
    tipoFiscal: String(r.fiscal_event_type),
  }));
  const fiscales = lista.filter(c => c.tipoFiscal !== 'NONE');
  return {
    gananciaPerdidaEur: lista.length ? lista.reduce((s, c) => s + c.gananciaPerdidaEur, 0) : null,
    // Solo los consumos con efecto fiscal (#828): uno NONE (principal de una devolución de margen, reubicación
    // del FIFO global, traslado) no es una transmisión y no suma en lo transmitido ni en su coste.
    ingresosEur: fiscales.reduce((s, c) => s + c.ingresosEur, 0),
    costeEur: fiscales.reduce((s, c) => s + c.costeEur, 0),
    consumos: lista,
    lotesNuevos: lotes.rows.map(r => ({
      asset: String(r.asset),
      cantidad: Number(r.quantity_original),
      costeBaseEur: Number(r.cost_basis_eur),
      precioUnidadEur: Number(r.price_per_unit_eur),
    })),
    faltantes: agruparDeficits(resultado.shortfalls.filter(s => s.txId === id))
      .map(d => ({ asset: d.asset, cantidad: d.missing, sinEfecto: d.sinEfecto, efecto: d.efecto })),
    errores: resultado.errors.filter(e => e.includes(id)),
    comisionesMayores: resultado.comisionesMayores.filter(c => c.txId === id)
      .map(({ asset, fecha, excesoEur }) => ({ asset, fecha, excesoEur })),
    sinPrecio: resultado.operacionesSinPrecio.filter(o => o.txId === id).map(({ asset, fecha }) => ({ asset, fecha })),
  };
}
