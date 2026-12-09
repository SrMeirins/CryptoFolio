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
//     traen hash y son distintos, nunca se emparejan.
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
  /** Unidades de la salida que no llegan y no estaban registradas como comisión (nivel 2, o 0 y salida sin comisión). */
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

/** Emparejamientos depósito con salida. Módulo puro. */
export function emparejarDepositos(movimientos: readonly MovimientoTraspaso[]): Map<string, Emparejamiento> {
  // Índice por wallet destino y activo: cada depósito solo mira las salidas hacia su wallet.
  const salidasPorDestino = new Map<string, MovimientoTraspaso[]>();
  for (const m of movimientos) {
    if ((m.operation_type !== 'WITHDRAW' && m.operation_type !== 'TRANSFER_INTERNAL') ||
        m.destination_pending || !m.destination_wallet_id || FIAT_NO_LOT.has(m.asset)) continue;
    const k = `${m.destination_wallet_id}|${m.asset}`;
    salidasPorDestino.set(k, [...(salidasPorDestino.get(k) ?? []), m]);
  }

  const candidatos: Candidato[] = [];
  for (const d of movimientos) {
    if (d.operation_type !== 'DEPOSIT_CRYPTO' || FIAT_NO_LOT.has(d.asset)) continue;
    for (const s of salidasPorDestino.get(`${d.wallet_id}|${d.asset}`) ?? []) {
      const nivel = nivelDe(s, d);
      if (nivel !== null) candidatos.push({ s, d, nivel, delta: Math.abs(d.timestamp.getTime() - s.timestamp.getTime()) });
    }
  }

  const out = new Map<string, Emparejamiento>();
  const salidasUsadas = new Set<string>();
  const asignar = (c: Candidato) => {
    salidasUsadas.add(c.s.id);
    const diferencia = c.s.amount - c.d.amount_net;
    const implicita = c.nivel === 2 || (c.nivel === 0 && sinComision(c.s) && diferencia > holgura(c.s.amount, c.d.amount_net) &&
      diferencia <= DIFERENCIA_MAXIMA * c.s.amount) ? diferencia : 0;
    out.set(c.d.id, { depositoId: c.d.id, salidaId: c.s.id, comisionImplicita: implicita });
  };

  for (const nivel of [0, 1, 2] as const) {
    for (;;) {
      const libres = candidatos.filter(c => c.nivel === nivel && !out.has(c.d.id) && !salidasUsadas.has(c.s.id));
      if (libres.length === 0) break;
      const porDeposito = new Map<string, Candidato[]>();
      const porSalida = new Map<string, number>();
      for (const c of libres) {
        porDeposito.set(c.d.id, [...(porDeposito.get(c.d.id) ?? []), c]);
        porSalida.set(c.s.id, (porSalida.get(c.s.id) ?? 0) + 1);
      }
      if (nivel === 2) {
        // Diferencia de cantidad: solo el candidato único por ambos lados.
        const unicos = libres.filter(c => porDeposito.get(c.d.id)!.length === 1 && porSalida.get(c.s.id) === 1);
        unicos.forEach(asignar);
        break;
      }
      // Primero los depósitos que solo tienen una salida posible; si no hay, el par más próximo.
      const forzados = libres.filter(c => porDeposito.get(c.d.id)!.length === 1).sort(porProximidad);
      asignar(forzados[0] ?? [...libres].sort(porProximidad)[0]);
    }
  }
  return out;
}

/** Lo mínimo para consultar: el `db` de la app, un Pool o un cliente. */
type Consultable = { query: (text: string) => Promise<{ rows: Record<string, unknown>[] }> };

/** Lee los movimientos implicados y devuelve los emparejamientos, por id de depósito. */
export async function cargarDepositosEmparejados(q: Consultable): Promise<Map<string, Emparejamiento>> {
  const res = await q.query(
    `SELECT id, operation_type, timestamp, asset, amount, amount_net, fee_amount,
            wallet_id, destination_wallet_id, destination_pending, tx_hash
     FROM transactions
     WHERE operation_type IN ('WITHDRAW', 'TRANSFER_INTERNAL', 'DEPOSIT_CRYPTO')
     ORDER BY timestamp, id`,
  );
  return emparejarDepositos(res.rows.map(r => ({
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
  })));
}

/** Emparejamientos como objeto JSON depósito a salida, para pasarlos a SQL como parámetro. */
export function emparejadosJson(emparejados: ReadonlyMap<string, Emparejamiento>): string {
  return JSON.stringify(Object.fromEntries([...emparejados].map(([d, e]) => [d, e.salidaId])));
}
