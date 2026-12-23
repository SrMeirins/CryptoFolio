import type { Transaction } from '../../../api/portfolio'
import { EXTERNAL_WALLET_NAME, FIAT_CURRENCIES } from '../../../constants/operations'
import { formatAmount, formatMoney } from '../../../utils/format'

// Frase que explica qué pasó en una operación (#556), por tipo: «Vendiste
// 0,5 AAA en Exchange X por 1.000,00 €». Funciones puras, sin estado.

type Tx = Pick<Transaction, 'operation_type' | 'asset' | 'amount' | 'cost_asset' | 'cost_amount'
  | 'wallet_name' | 'destination_wallet_name' | 'traspaso_salida_id' | 'traspaso_origen_wallet_name' | 'comision_implicita' | 'destination_pending'>

const isFiat = (a: string | null | undefined) => !!a && FIAT_CURRENCIES.has(a.toUpperCase())

/** Cantidad con su activo; EUR y USD con el formato de dinero. */
export function quantity(amount: string | number | null | undefined, asset: string | null | undefined): string {
  const n = Number(amount ?? 0)
  if (asset === 'EUR' || asset === 'USD') return formatMoney(n, asset)
  return `${formatAmount(n, 8)} ${asset ?? ''}`.trim()
}

/**
 * Cuenta de la wallet solo si aporta algo (#556): si coincide con el nombre
 * de la wallet («Bitvavo · Bitvavo») no se repite.
 */
export function accountLabel(walletName: string, account: string | null | undefined): string | null {
  const a = account?.trim()
  if (!a) return null
  return a.localeCompare(walletName.trim(), 'es', { sensitivity: 'base' }) === 0 ? null : a
}

const BUYS = new Set(['BUY', 'BUY_FIAT', 'BUY_CRYPTO'])
const SELLS = new Set(['SELL', 'SELL_FIAT', 'SELL_CRYPTO'])

const INCOME: Record<string, string> = {
  STAKING_REWARD: 'por staking', MINING_REWARD: 'por minería', LENDING_INTEREST: 'en intereses',
  LENDING_INTEREST_LOCKED: 'en intereses de un producto bloqueado', CASHBACK: 'de cashback',
  AIRDROP: 'en un airdrop', FORK: 'por un fork',
}

/** Lo que se entrega y lo que se recibe en una compra o venta: el nombre depende de ello (#488). */
function sides(tx: Tx) {
  const own = { asset: tx.asset, amount: tx.amount }
  const other = tx.cost_asset && tx.cost_amount ? { asset: tx.cost_asset, amount: tx.cost_amount } : null
  return BUYS.has(tx.operation_type) ? { given: other, received: own } : { given: own, received: other }
}

function trade(tx: Tx): string {
  const { given, received } = sides(tx)
  const w = tx.wallet_name
  if (!given) return `Compraste ${quantity(received!.amount, received!.asset)} en ${w}.`
  if (!received) return `Vendiste ${quantity(given.amount, given.asset)} en ${w}.`
  const g = quantity(given.amount, given.asset)
  const r = quantity(received.amount, received.asset)
  if (isFiat(given.asset) && !isFiat(received.asset)) return `Compraste ${r} en ${w} por ${g}.`
  if (!isFiat(given.asset) && isFiat(received.asset)) return `Vendiste ${g} en ${w} por ${r}.`
  return `Cambiaste ${g} por ${r} en ${w}.`
}

/** Frase explicativa de la operación, en segunda persona y con sus cifras. */
export function explainOperation(tx: Tx): string {
  const op = tx.operation_type
  const q = quantity(tx.amount, tx.asset)
  const w = tx.wallet_name
  const dest = tx.destination_wallet_name
  if (BUYS.has(op) || SELLS.has(op)) return trade(tx)
  if (INCOME[op]) return `Recibiste ${q} ${INCOME[op]} en ${w}.`
  switch (op) {
    case 'DEPOSIT_CRYPTO':
      // Llegada de un traspaso ya registrado (#681).
      if (tx.traspaso_salida_id) return tx.traspaso_origen_wallet_name
        ? `Recibiste ${q} en ${w} desde ${tx.traspaso_origen_wallet_name}, otra wallet tuya.`
        : `Recibiste ${q} en ${w} desde otra wallet tuya.`
      return `Depositaste ${q} en ${w}.`
    case 'DEPOSIT_FIAT':
      return `Depositaste ${q} en ${w}.`
    case 'WITHDRAW':
    case 'TRANSFER_INTERNAL':
      if (dest && dest !== EXTERNAL_WALLET_NAME) {
        const moved = `Moviste ${q} de ${w} a ${dest}, otra wallet tuya.`
        // Lo que no llegó sin estar apuntado se trata como comisión de red (#681).
        const implicit = Number(tx.comision_implicita ?? 0)
        if (implicit <= 0) return moved
        const arrived = quantity(Number(tx.amount) - implicit, tx.asset)
        return `${moved} Llegaron ${arrived}: la diferencia de ${quantity(implicit, tx.asset)} se trata como comisión de red.`
      }
      // Sin destino asignado no se sabe adónde fue (#724).
      if (tx.destination_pending && op === 'WITHDRAW') return `Retiraste ${q} de ${w}. Aún no has indicado a qué wallet fue.`
      return `Retiraste ${q} de ${w} a una wallet que no está registrada como tuya.`
    case 'WITHDRAW_FIAT':
      return `Retiraste ${q} de ${w} a tu banco o tarjeta.`
    case 'STAKING_LOCK': return `Bloqueaste ${q} en staking en ${w}.`
    case 'STAKING_UNLOCK': return `Desbloqueaste ${q} del staking en ${w}.`
    case 'LAUNCHPOOL_LOCK': return `Bloqueaste ${q} en un launchpool en ${w}.`
    case 'LAUNCHPOOL_UNLOCK': return `Desbloqueaste ${q} de un launchpool en ${w}.`
    case 'MARGIN_BORROW': return `Tomaste prestados ${q} en el margen de ${w}.`
    case 'MARGIN_REPAY': return `Devolviste ${q} del préstamo de margen en ${w}.`
    case 'GIFT_SENT': return `Regalaste ${q} desde ${w}.`
    case 'LOST': return `Diste por perdidos ${q} en ${w}.`
    case 'FEE':
    case 'FEE_NETWORK':
    case 'FEE_EXCHANGE':
      return `Pagaste una comisión de ${q} en ${w}.`
    case 'IGNORED': return 'Operación ignorada: no cuenta en el FIFO ni en Fiscal.'
    default: return `Operación de ${q} en ${w}.`
  }
}
