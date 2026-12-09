import { FIAT_NO_LOT } from './constants';

// Depósitos de cripto que son la llegada de un traspaso ya registrado (#681).
//
// Una retirada (WITHDRAW) o transferencia interna con destino mueve sus lotes a
// la wallet destino conservando coste y fecha. Si además está el DEPOSIT_CRYPTO
// de esa llegada (el importador de la wallet destino lo trae, o se dio de alta a
// mano), abrir otro lote contaría las mismas unidades dos veces. Ese depósito se
// empareja con su salida y el motor no le abre lote; tampoco es capital aportado.
//
// Regla, uno a uno y en cada recálculo (no depende del orden de importación):
//  - mismo activo (cripto) y la wallet del depósito es el destino de la salida;
//  - si ambos traen hash de transacción, manda el hash: iguales emparejan y
//    distintos nunca;
//  - si no, misma cantidad (lo que llega: `amount` de la salida, `amount_net`
//    del depósito, tolerancia relativa 1e-6) y llegada entre 1 h antes (relojes
//    de exchanges distintos) y 72 h después de la salida.
// Con varios candidatos gana el par más próximo en el tiempo.

export interface MovimientoTraspaso {
  id: string;
  operation_type: string;
  timestamp: Date;
  asset: string;
  amount: number;
  amount_net: number;
  wallet_id: string;
  destination_wallet_id: string | null;
  destination_pending: boolean;
  tx_hash: string | null;
}

const ANTES_MS = 60 * 60 * 1000;
const DESPUES_MS = 72 * 60 * 60 * 1000;
const TOLERANCIA_RELATIVA = 1e-6;

const mismaCantidad = (a: number, b: number) =>
  Math.abs(a - b) <= Math.max(1e-12, TOLERANCIA_RELATIVA * Math.max(Math.abs(a), Math.abs(b)));

const hashNormalizado = (h: string | null) => {
  const t = h?.trim().toLowerCase().replace(/^0x/, '');
  return t ? t : null;
};

/** Ids de los DEPOSIT_CRYPTO emparejados con una salida a su wallet. Módulo puro. */
export function emparejarDepositos(movimientos: readonly MovimientoTraspaso[]): Set<string> {
  const salidas = movimientos.filter(m =>
    (m.operation_type === 'WITHDRAW' || m.operation_type === 'TRANSFER_INTERNAL') &&
    !m.destination_pending && m.destination_wallet_id && !FIAT_NO_LOT.has(m.asset));
  const depositos = movimientos.filter(m => m.operation_type === 'DEPOSIT_CRYPTO' && !FIAT_NO_LOT.has(m.asset));

  // Prioridad 0: mismo hash; 1: cantidad y ventana. Dentro, el más próximo.
  const candidatos: { salida: string; deposito: string; prioridad: number; delta: number }[] = [];
  for (const s of salidas) {
    const hs = hashNormalizado(s.tx_hash);
    for (const d of depositos) {
      if (d.asset !== s.asset || d.wallet_id !== s.destination_wallet_id) continue;
      const hd = hashNormalizado(d.tx_hash);
      const delta = d.timestamp.getTime() - s.timestamp.getTime();
      if (hs && hd) {
        if (hs === hd) candidatos.push({ salida: s.id, deposito: d.id, prioridad: 0, delta: Math.abs(delta) });
        continue;
      }
      if (delta < -ANTES_MS || delta > DESPUES_MS) continue;
      if (!mismaCantidad(s.amount, d.amount_net)) continue;
      candidatos.push({ salida: s.id, deposito: d.id, prioridad: 1, delta: Math.abs(delta) });
    }
  }
  candidatos.sort((a, b) => a.prioridad - b.prioridad || a.delta - b.delta);

  const usadas = new Set<string>();
  const emparejados = new Set<string>();
  for (const c of candidatos) {
    if (usadas.has(c.salida) || emparejados.has(c.deposito)) continue;
    usadas.add(c.salida);
    emparejados.add(c.deposito);
  }
  return emparejados;
}

/** Lee los movimientos implicados y devuelve los depósitos emparejados. */
export async function cargarDepositosEmparejados(
  q: { query: (text: string) => Promise<{ rows: Record<string, unknown>[] }> },
): Promise<Set<string>> {
  const res = await q.query(
    `SELECT id, operation_type, timestamp, asset, amount, amount_net,
            wallet_id, destination_wallet_id, destination_pending, tx_hash
     FROM transactions
     WHERE operation_type IN ('WITHDRAW', 'TRANSFER_INTERNAL', 'DEPOSIT_CRYPTO')`,
  );
  return emparejarDepositos(res.rows.map(r => ({
    id: r.id as string,
    operation_type: r.operation_type as string,
    timestamp: new Date(r.timestamp as string | Date),
    asset: r.asset as string,
    amount: parseFloat(r.amount as string),
    amount_net: parseFloat(r.amount_net as string),
    wallet_id: r.wallet_id as string,
    destination_wallet_id: (r.destination_wallet_id as string | null) ?? null,
    destination_pending: Boolean(r.destination_pending),
    tx_hash: (r.tx_hash as string | null) ?? null,
  })));
}
