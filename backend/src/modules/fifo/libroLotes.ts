import { randomUUID } from 'crypto';
import type { PoolClient } from 'pg';
import { FIFO_DUST_EPSILON, type FifoLot } from './constants';
import type { CriterioValor } from './valoracion';

// Lotes y consumos de un recálculo, en memoria (#737). El motor los crea,
// consume y traslada aquí, sin una consulta por lote, y al terminar se vuelcan
// a la BD con un INSERT por tabla. Mismo orden que la consulta de antes: por
// fecha de adquisición original y, a igualdad, por orden de creación.

export interface Lote extends FifoLot {
  /** Orden de creación: desempate a igual `openedAt` (antes, created_at con clock_timestamp()). */
  orden: number;
  cerrado: boolean;
  porDeficit: boolean;
  originLotId: string | null;
}

export type TipoConsumo = 'GAIN' | 'LOSS' | 'NO_COMPUTABLE' | 'NONE';

export interface Consumo {
  lotId: string;
  asset: string;
  txId: string;
  cantidad: number;
  costeEur: number;
  obtenidoEur: number;
  resultadoEur: number;
  tipo: TipoConsumo;
  consumidoEn: Date;
  valoracion: CriterioValor | null;
  valorEntregadoEur: number | null;
  valorRecibidoEur: number | null;
}

export interface NuevoLote {
  asset: string; quantity: number; costBasisEur: number; pricePerUnitEur: number; feeEur: number;
  txId: string; openedAt: Date; walletId: string; usdPerEur: number | null;
  originLotId?: string | null;
}

const posterior = (a: Lote, b: Lote) => a.openedAt.getTime() - b.openedAt.getTime() || a.orden - b.orden;

export class LibroLotes {
  readonly lotes: Lote[] = [];
  readonly consumos: Consumo[] = [];
  /** Lotes abiertos de cada activo, ordenados. Los cerrados se quitan al cerrarse. */
  private readonly abiertos = new Map<string, Lote[]>();
  /** Activo y wallet que han tenido algún lote que no es de déficit. */
  private readonly conHistoria = new Set<string>();
  private readonly consumosPorTx = new Map<string, Consumo[]>();

  abrir(n: NuevoLote): Lote {
    const lote: Lote = {
      id: randomUUID(), asset: n.asset, quantityOriginal: n.quantity, quantityRemaining: n.quantity,
      costBasisEur: n.costBasisEur, pricePerUnitEur: n.pricePerUnitEur, feeEur: n.feeEur,
      openedAt: n.openedAt, walletId: n.walletId, openTransactionId: n.txId, usdPerEur: n.usdPerEur,
      orden: this.lotes.length, cerrado: false, porDeficit: false, originLotId: n.originLotId ?? null,
    };
    this.lotes.push(lote);
    this.conHistoria.add(`${n.asset}|${n.walletId}`);
    const lista = this.abiertos.get(n.asset) ?? [];
    // Inserción ordenada: un traslado conserva la fecha de origen y cae en medio.
    let i = lista.length;
    while (i > 0 && posterior(lista[i - 1], lote) > 0) i--;
    lista.splice(i, 0, lote);
    this.abiertos.set(n.asset, lista);
    return lote;
  }

  /** Lote propio de coste 0 de un déficit (#709): nace cerrado. */
  abrirDeficit(asset: string, cantidad: number, txId: string, openedAt: Date, walletId: string): Lote {
    const lote: Lote = {
      id: randomUUID(), asset, quantityOriginal: cantidad, quantityRemaining: 0, costBasisEur: 0, pricePerUnitEur: 0,
      feeEur: 0, openedAt, walletId, openTransactionId: txId, usdPerEur: null,
      orden: this.lotes.length, cerrado: true, porDeficit: true, originLotId: null,
    };
    this.lotes.push(lote);
    return lote;
  }

  /** Lotes abiertos con remanente de un activo; de una wallet o, con null, de todas (FIFO global). */
  abiertosDe(asset: string, walletId: string | null): Lote[] {
    const lista = this.abiertos.get(asset) ?? [];
    return lista.filter(l => l.quantityRemaining > FIFO_DUST_EPSILON && (walletId === null || l.walletId === walletId));
  }

  /** Si la wallet tuvo alguna vez un lote del activo que no fuera de déficit. */
  tuvoLotes(asset: string, walletId: string): boolean {
    return this.conHistoria.has(`${asset}|${walletId}`);
  }

  actualizar(lote: Lote, remanente: number, coste: number): void {
    lote.quantityRemaining = Math.max(0, remanente);
    lote.costBasisEur = Math.max(0, coste);
    const cerrado = remanente <= FIFO_DUST_EPSILON;
    if (cerrado && !lote.cerrado) {
      const lista = this.abiertos.get(lote.asset) ?? [];
      const i = lista.indexOf(lote);
      if (i >= 0) lista.splice(i, 1);
    }
    lote.cerrado = cerrado;
  }

  consumir(c: Omit<Consumo, 'valoracion' | 'valorEntregadoEur' | 'valorRecibidoEur'>): void {
    const consumo: Consumo = { ...c, valoracion: null, valorEntregadoEur: null, valorRecibidoEur: null };
    this.consumos.push(consumo);
    const lista = this.consumosPorTx.get(c.txId);
    if (lista) lista.push(consumo); else this.consumosPorTx.set(c.txId, [consumo]);
  }

  /** Cómo se valoró la transmisión (#599), en los consumos con efecto fiscal de un activo de la operación. */
  marcarValoracion(txId: string, asset: string, criterio: CriterioValor, valores?: { valorEntregado: number; valorRecibido: number }): void {
    for (const c of this.consumosPorTx.get(txId) ?? []) {
      if (c.asset !== asset || c.tipo === 'NONE' || c.valoracion !== null) continue;
      c.valoracion = criterio;
      c.valorEntregadoEur = valores?.valorEntregado ?? null;
      c.valorRecibidoEur = valores?.valorRecibido ?? null;
    }
  }

  /**
   * Vuelca los lotes y consumos con un INSERT por tabla (arrays con `unnest`).
   * created_at sigue el orden de creación, como con clock_timestamp() lote a lote.
   */
  async volcar(client: PoolClient): Promise<void> {
    if (this.lotes.length > 0) {
      const l = this.lotes;
      await client.query(
        `INSERT INTO fifo_lots (
           id, asset, quantity_original, quantity_remaining, cost_basis_eur, price_per_unit_eur, fee_eur,
           open_transaction_id, opened_at, wallet_id, usd_per_eur, origin_lot_id, is_closed, closed_at, por_deficit, created_at)
         SELECT u.id, u.asset, u.qo, u.qr, u.coste, u.ppu, u.fee, u.tx, u.abierto, u.wallet, u.usd, u.origen,
                u.cerrado, CASE WHEN u.cerrado THEN NOW() END, u.deficit, clock_timestamp() + u.n * interval '1 microsecond'
         FROM unnest($1::uuid[], $2::text[], $3::numeric[], $4::numeric[], $5::numeric[], $6::numeric[], $7::numeric[],
                     $8::uuid[], $9::timestamptz[], $10::uuid[], $11::numeric[], $12::uuid[], $13::boolean[], $14::boolean[])
              WITH ORDINALITY AS u(id, asset, qo, qr, coste, ppu, fee, tx, abierto, wallet, usd, origen, cerrado, deficit, n)`,
        [l.map(x => x.id), l.map(x => x.asset), l.map(x => x.quantityOriginal), l.map(x => x.quantityRemaining),
          l.map(x => x.costBasisEur), l.map(x => x.pricePerUnitEur), l.map(x => x.feeEur), l.map(x => x.openTransactionId),
          l.map(x => x.openedAt), l.map(x => x.walletId), l.map(x => x.usdPerEur), l.map(x => x.originLotId),
          l.map(x => x.cerrado), l.map(x => x.porDeficit)],
      );
    }
    if (this.consumos.length > 0) {
      const c = this.consumos;
      await client.query(
        `INSERT INTO fifo_lot_consumptions (
           lot_id, consuming_transaction_id, quantity_consumed, cost_basis_consumed_eur, proceeds_eur, gain_loss_eur,
           fiscal_event_type, consumed_at, valoracion, valor_entregado_eur, valor_recibido_eur)
         SELECT * FROM unnest($1::uuid[], $2::uuid[], $3::numeric[], $4::numeric[], $5::numeric[], $6::numeric[],
                              $7::fiscal_event_type[], $8::timestamptz[], $9::text[], $10::numeric[], $11::numeric[])`,
        [c.map(x => x.lotId), c.map(x => x.txId), c.map(x => x.cantidad), c.map(x => x.costeEur), c.map(x => x.obtenidoEur),
          c.map(x => x.resultadoEur), c.map(x => x.tipo), c.map(x => x.consumidoEn), c.map(x => x.valoracion),
          c.map(x => x.valorEntregadoEur), c.map(x => x.valorRecibidoEur)],
      );
    }
  }
}
