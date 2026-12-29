import { FIAT_NO_LOT } from './constants';

// Depósitos de cripto que son la llegada de un traspaso ya registrado (#681).
//
// Una retirada (WITHDRAW) o transferencia interna con destino mueve sus lotes a
// la wallet destino conservando coste y fecha. Si además está el DEPOSIT_CRYPTO
// de esa llegada (el importador de la wallet destino lo trae, o se dio de alta a
// mano), abrir otro lote contaría las mismas unidades dos veces. Ese depósito se
// empareja con su salida: el motor no le abre lote (salvo por las unidades que la
// salida no pudo mover por falta de lotes) y no cuenta como capital aportado.
//
// Se calcula en cada lectura, sin persistir: no depende del orden de importación
// y se corrige solo al editar cualquiera de los dos lados. El motor, los flujos
// de capital y el Historial lo calculan cada uno en su propia lectura: con los
// mismos datos dan el mismo resultado; una escritura entre dos lecturas puede
// verse en una y no en otra hasta la siguiente, como cualquier otra edición.
//
// Reglas, uno a uno, por niveles (un nivel solo usa lo que dejaron libre los anteriores):
//  0. Mismo hash de transacción en ambos lados y depósito <= salida. Si los dos
//     traen hash y son distintos, nunca se emparejan. Lo que no llega (salida
//     menos depósito, sin límite) es comisión implícita: la registrada ya va
//     aparte de `amount`, que es lo que debería llegar.
//  1. Sin conflicto de hash: misma cantidad (lo que llega: `amount` de la
//     salida, `amount_net` del depósito, tolerancia relativa 1e-6) y llegada
//     entre 1 h antes (relojes de exchanges distintos) y 24 h después.
//  2. Como 1, pero la salida no tiene comisión registrada y el depósito es algo
//     menor (diferencia de hasta el 1 %): solo si es el único candidato por
//     ambos lados. La diferencia es la comisión de red que el exchange de origen
//     no apuntó aparte (Binance sin historial de retiradas da el bruto); el motor
//     la trata como comisión de la salida, con su efecto fiscal.
// Dentro de cada nivel se asignan primero los depósitos con un único candidato
// (así un par cercano no deja sin pareja a un depósito que solo encaja con otra
// salida) y después el par más próximo en el tiempo; los empates, por id.
// Sin hash, dos traspasos con la misma cantidad, activo y wallets en la misma
// ventana pueden cruzarse: ambos depósitos quedan emparejados igual y no cambia
// ningún saldo, solo qué salida figura como origen de cada llegada.

export interface MovimientoTraspaso {
  id: string;
  operation_type: string;
  timestamp: Date;
  asset: string;
  amount: number;
  amount_net: number;
  fee_amount: number | null;
  wallet_id: string;
  destination_wallet_id: string | null;
  destination_pending: boolean;
  tx_hash: string | null;
}

export interface Emparejamiento {
  depositoId: string;
  salidaId: string;
  /** Unidades de la salida que no llegan y no estaban registradas como comisión (niveles 0 y 2). */
  comisionImplicita: number;
}

const ANTES_MS = 60 * 60 * 1000;
const DESPUES_MS = 24 * 60 * 60 * 1000;
const TOLERANCIA_RELATIVA = 1e-6;
const DIFERENCIA_MAXIMA = 0.01;

const holgura = (a: number, b: number) => Math.max(1e-12, TOLERANCIA_RELATIVA * Math.max(Math.abs(a), Math.abs(b)));
const mismaCantidad = (a: number, b: number) => Math.abs(a - b) <= holgura(a, b);

const hashNormalizado = (h: string | null) => {
  const t = h?.trim().toLowerCase().replace(/^0x/, '');
  return t ? t : null;
};

const sinComision = (s: MovimientoTraspaso) => !s.fee_amount || s.fee_amount <= 0;

interface Candidato { s: MovimientoTraspaso; d: MovimientoTraspaso; nivel: 0 | 1 | 2; delta: number }

/** Nivel del par, o null si no son candidatos. */
function nivelDe(s: MovimientoTraspaso, d: MovimientoTraspaso): 0 | 1 | 2 | null {
  const hs = hashNormalizado(s.tx_hash);
  const hd = hashNormalizado(d.tx_hash);
  if (hs && hd) return hs === hd && d.amount_net <= s.amount + holgura(s.amount, d.amount_net) ? 0 : null;
  const delta = d.timestamp.getTime() - s.timestamp.getTime();
  if (delta < -ANTES_MS || delta > DESPUES_MS) return null;
  if (mismaCantidad(s.amount, d.amount_net)) return 1;
  if (sinComision(s) && d.amount_net < s.amount && s.amount - d.amount_net <= DIFERENCIA_MAXIMA * s.amount) return 2;
  return null;
}

const porProximidad = (a: Candidato, b: Candidato) =>
  a.delta - b.delta || (a.d.id < b.d.id ? -1 : a.d.id > b.d.id ? 1 : 0) || (a.s.id < b.s.id ? -1 : a.s.id > b.s.id ? 1 : 0);

/** Primer índice con hora >= `t` en una lista ordenada por hora. */
function primeraDesde(xs: readonly MovimientoTraspaso[], t: number): number {
  let lo = 0, hi = xs.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (xs[m].timestamp.getTime() < t) lo = m + 1; else hi = m;
  }
  return lo;
}

function agrupar<T>(xs: readonly T[], clave: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of xs) {
    const k = clave(x);
    const l = m.get(k);
    if (l) l.push(x); else m.set(k, [x]);
  }
  return m;
}

/** Montículo binario mínimo según `cmp`. */
class Monticulo<T> {
  private a: T[] = [];
  constructor(private cmp: (x: T, y: T) => number) {}
  push(x: T) {
    const a = this.a;
    a.push(x);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.cmp(a[i], a[p]) >= 0) break;
      [a[i], a[p]] = [a[p], a[i]];
      i = p;
    }
  }
  pop(): T | undefined {
    const a = this.a;
    if (a.length === 0) return undefined;
    const top = a[0];
    const last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && this.cmp(a[l], a[m]) < 0) m = l;
        if (r < a.length && this.cmp(a[r], a[m]) < 0) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m], a[i]];
        i = m;
      }
    }
    return top;
  }
}

/** Emparejamientos depósito con salida. Módulo puro. */
export function emparejarDepositos(movimientos: readonly MovimientoTraspaso[]): Map<string, Emparejamiento> {
  // Índice por wallet destino y activo: cada depósito solo mira las salidas hacia su wallet.
  const salidasPorDestino = new Map<string, MovimientoTraspaso[]>();
  for (const m of movimientos) {
    if ((m.operation_type !== 'WITHDRAW' && m.operation_type !== 'TRANSFER_INTERNAL') ||
        m.destination_pending || !m.destination_wallet_id || FIAT_NO_LOT.has(m.asset)) continue;
    const k = `${m.destination_wallet_id}|${m.asset}`;
    const lista = salidasPorDestino.get(k);
    if (lista) lista.push(m); else salidasPorDestino.set(k, [m]);
  }

  // Por destino: las salidas en orden de hora (para acotar la ventana con una
  // búsqueda binaria) y las que traen hash, por hash.
  const indices = new Map<string, { porHora: MovimientoTraspaso[]; porHash: Map<string, MovimientoTraspaso[]> }>();
  for (const [k, lista] of salidasPorDestino) {
    const porHora = [...lista].sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
    indices.set(k, { porHora, porHash: agrupar(lista.filter(m => hashNormalizado(m.tx_hash)), m => hashNormalizado(m.tx_hash)!) });
  }

  const candidatos: Candidato[] = [];
  const anadir = (s: MovimientoTraspaso, d: MovimientoTraspaso) => {
    const nivel = nivelDe(s, d);
    if (nivel !== null) candidatos.push({ s, d, nivel, delta: Math.abs(d.timestamp.getTime() - s.timestamp.getTime()) });
  };
  for (const d of movimientos) {
    if (d.operation_type !== 'DEPOSIT_CRYPTO' || FIAT_NO_LOT.has(d.asset)) continue;
    const idx = indices.get(`${d.wallet_id}|${d.asset}`);
    if (!idx) continue;
    const hd = hashNormalizado(d.tx_hash);
    // Con hash en ambos lados solo cuenta el mismo hash, a cualquier hora.
    if (hd) for (const s of idx.porHash.get(hd) ?? []) anadir(s, d);
    // Sin hash en algún lado: salidas entre 24 h antes y 1 h después del depósito.
    const t = d.timestamp.getTime();
    for (let i = primeraDesde(idx.porHora, t - DESPUES_MS); i < idx.porHora.length; i++) {
      const s = idx.porHora[i];
      if (s.timestamp.getTime() > t + ANTES_MS) break;
      if (!(hd && hashNormalizado(s.tx_hash))) anadir(s, d);
    }
  }

  const out = new Map<string, Emparejamiento>();
  const salidasUsadas = new Set<string>();
  const asignar = (c: Candidato) => {
    salidasUsadas.add(c.s.id);
    const diferencia = c.s.amount - c.d.amount_net;
    const implicita = c.nivel === 2 || (c.nivel === 0 && diferencia > holgura(c.s.amount, c.d.amount_net)) ? diferencia : 0;
    out.set(c.d.id, { depositoId: c.d.id, salidaId: c.s.id, comisionImplicita: implicita });
  };

  for (const nivel of [0, 1, 2] as const) {
    const libres = candidatos.filter(c => c.nivel === nivel && !out.has(c.d.id) && !salidasUsadas.has(c.s.id));
    if (libres.length === 0) continue;
    const porDeposito = agrupar(libres, c => c.d.id);
    const porSalida = agrupar(libres, c => c.s.id);
    if (nivel === 2) {
      // Diferencia de cantidad: solo el candidato único por ambos lados.
      for (const c of libres) if (porDeposito.get(c.d.id)!.length === 1 && porSalida.get(c.s.id)!.length === 1) asignar(c);
      continue;
    }
    // Primero los depósitos que solo tienen una salida posible; si no hay, el par
    // más próximo. Con montículos y recuentos vivos: O(C log C) en vez de
    // recalcular los libres tras cada asignación.
    const vivos = new Map([...porDeposito].map(([d, l]) => [d, l.length]));
    const forzados = new Monticulo<Candidato>(porProximidad);
    const todos = new Monticulo<Candidato>(porProximidad);
    for (const c of libres) {
      todos.push(c);
      if (vivos.get(c.d.id) === 1) forzados.push(c);
    }
    const libre = (c: Candidato) => !out.has(c.d.id) && !salidasUsadas.has(c.s.id);
    for (;;) {
      let c = forzados.pop();
      while (c && !libre(c)) c = forzados.pop();
      if (!c) {
        c = todos.pop();
        while (c && !libre(c)) c = todos.pop();
      }
      if (!c) break;
      asignar(c);
      // Los otros depósitos que contaban con esta salida pierden un candidato.
      for (const o of porSalida.get(c.s.id)!) {
        if (o === c || out.has(o.d.id)) continue;
        const n = vivos.get(o.d.id)! - 1;
        vivos.set(o.d.id, n);
        if (n === 1) {
          const unico = porDeposito.get(o.d.id)!.find(libre);
          if (unico) forzados.push(unico);
        }
      }
    }
  }
  return out;
}

/** Lo mínimo para consultar: el `db` de la app, un Pool o un cliente. */
type Consultable = { query: (text: string) => Promise<{ rows: Record<string, unknown>[] }> };

/** Lee los movimientos que pueden formar un traspaso (salidas y depósitos de cripto). */
export async function leerMovimientosTraspaso(q: Consultable): Promise<MovimientoTraspaso[]> {
  const res = await q.query(
    `SELECT id, operation_type, timestamp, asset, amount, amount_net, fee_amount,
            wallet_id, destination_wallet_id, destination_pending, tx_hash
     FROM transactions
     WHERE operation_type IN ('WITHDRAW', 'TRANSFER_INTERNAL', 'DEPOSIT_CRYPTO')
     ORDER BY timestamp, id`,
  );
  return res.rows.map(r => ({
    id: r.id as string,
    operation_type: r.operation_type as string,
    timestamp: new Date(r.timestamp as string | Date),
    asset: r.asset as string,
    amount: parseFloat(r.amount as string),
    amount_net: parseFloat(r.amount_net as string),
    fee_amount: r.fee_amount != null ? parseFloat(r.fee_amount as string) : null,
    wallet_id: r.wallet_id as string,
    destination_wallet_id: (r.destination_wallet_id as string | null) ?? null,
    destination_pending: Boolean(r.destination_pending),
    tx_hash: (r.tx_hash as string | null) ?? null,
  }));
}

/** Lee los movimientos implicados y devuelve los emparejamientos, por id de depósito. */
export async function cargarDepositosEmparejados(q: Consultable): Promise<Map<string, Emparejamiento>> {
  return emparejarDepositos(await leerMovimientosTraspaso(q));
}

// Caché de servidor de los emparejamientos (#738, compartida con #739): se
// valida con la versión de las transacciones (migración 044), que cambia en
// cualquier escritura, así que no hace falta avisar desde cada ruta. Única
// excepción: los precios de rendimientos que escribe el motor FIFO
// (price_per_unit) no la cambian, y los emparejamientos no dependen de ellos. La versión
// se lee ANTES que los datos: si una escritura se confirma entre las dos
// lecturas, la entrada queda con la versión vieja y la siguiente petición
// recarga (nunca se sirve algo más viejo que su versión).
interface EntradaCache { version: string; emparejados: Map<string, Emparejamiento>; json?: string }
let cache: EntradaCache | null = null;

type ConsultableVersion = Consultable & { query: (text: string) => Promise<{ rows: Record<string, unknown>[] }> };

async function entradaVigente(q: ConsultableVersion): Promise<EntradaCache> {
  const v = await q.query(`SELECT version FROM versiones_datos WHERE nombre = 'transacciones'`);
  const version = String(v.rows[0]?.version ?? '');
  const actual = cache;
  if (version && actual && actual.version === version) return actual;
  const emparejados = await cargarDepositosEmparejados(q);
  const nueva: EntradaCache = { version, emparejados };
  if (version) cache = nueva;
  return nueva;
}

/**
 * Como `cargarDepositosEmparejados`, pero reutiliza el resultado mientras no
 * haya escrituras. Para lecturas fuera de una transacción de escritura (el
 * motor FIFO, que lee sus propios cambios sin confirmar, no debe usarla). El
 * mapa devuelto es compartido: no se modifica.
 */
export async function cargarDepositosEmparejadosCacheados(q: ConsultableVersion): Promise<ReadonlyMap<string, Emparejamiento>> {
  return (await entradaVigente(q)).emparejados;
}

/** `emparejadosJson` de la caché vigente (el JSON también se reutiliza). */
export async function emparejadosJsonCacheado(q: ConsultableVersion): Promise<string> {
  const e = await entradaVigente(q);
  return (e.json ??= emparejadosJson(e.emparejados));
}

/** Vacía la caché (los tests que cambian datos fuera de la versión). */
export function vaciarCacheEmparejados(): void { cache = null; }

/**
 * Emparejamientos como objeto JSON por id de operación, para pasarlos a SQL como
 * parámetro: el depósito apunta a su salida y la salida a su llegada, con la
 * comisión implícita si la hay.
 */
export function emparejadosJson(emparejados: ReadonlyMap<string, Emparejamiento>): string {
  const o: Record<string, { salida?: string; llegada?: string; comision?: number }> = {};
  for (const e of emparejados.values()) {
    o[e.depositoId] = { salida: e.salidaId };
    o[e.salidaId] = { llegada: e.depositoId, ...(e.comisionImplicita > 0 ? { comision: e.comisionImplicita } : {}) };
  }
  return JSON.stringify(o);
}
