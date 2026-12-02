import type { ManualTxPreview, OperationType } from '../../api/portfolio'
import { formatAmount, formatEur, formatEurSigned } from '../../utils/format'
import { campoDeSalida } from './tiposOperacion'

// Resumen en vivo del paso 2 de «Nueva operación» (#551): qué cambia en la
// cartera y qué efecto fiscal tiene, a partir de lo escrito y de la simulación
// del motor FIFO. Función pura: la pantalla solo lo pinta.

export type Tono = 'positivo' | 'negativo' | 'neutro'

export interface LineaCartera { etiqueta: string; valor: string; tono: Tono }

export interface EfectoFiscal {
  titulo: string
  /** Importe con signo, o null si no hay (sin efecto, o aún sin calcular). */
  valor: string | null
  tono: Tono
  detalle: string
}

export interface Resumen {
  cartera: LineaCartera[]
  fiscal: EfectoFiscal
  avisos: string[]
}

export interface EntradaResumen {
  tipo: OperationType
  campos: Record<string, unknown>
  /** Simulación del motor para estos datos; null mientras no hay o el formulario está a medias. */
  preview: ManualTxPreview | null
  calculando: boolean
  /** Saldo del activo que sale, en la wallet elegida; null si no se conoce. */
  saldo: number | null
}

const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v !== '' ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}
const texto = (v: unknown): string => (typeof v === 'string' ? v.toUpperCase() : '')
const cantidad = (n: number, activo: string) => `${formatAmount(n)} ${activo}`.trim()

function lineasCartera(t: OperationType, c: Record<string, unknown>, saldo: number | null): { lineas: LineaCartera[]; avisos: string[] } {
  const lineas: LineaCartera[] = []
  const avisos: string[] = []
  const activo = texto(c.asset)
  const cant = num(c.amount)
  const costeActivo = texto(c.cost_asset)
  const costeCant = num(c.cost_amount)
  const comision = num(c.fee_amount)
  const comisionActivo = texto(c.fee_asset)

  const entra = (a: string, n: number | null) => { if (a && n) lineas.push({ etiqueta: 'Entra', valor: `+${cantidad(n, a)}`, tono: 'positivo' }) }
  const sale = (a: string, n: number | null) => { if (a && n) lineas.push({ etiqueta: 'Sale', valor: `−${cantidad(n, a)}`, tono: 'negativo' }) }

  switch (t.id) {
    case 'BUY_CRYPTO':
      entra(activo, cant); sale(costeActivo, costeCant); break
    case 'SELL_CRYPTO':
      sale(activo, cant); entra(costeActivo, costeCant); break
    case 'SELL_FIAT':
      sale(activo, cant); entra('EUR', costeCant); break
    case 'BUY_FIAT':
      entra(activo, cant); sale('EUR', costeCant); break
    case 'FEE_NETWORK': case 'FEE_EXCHANGE':
      sale(comisionActivo, comision); break
    case 'TRANSFER_INTERNAL':
      if (activo && cant) lineas.push({ etiqueta: 'Mueve', valor: cantidad(cant, activo), tono: 'neutro' })
      break
    default:
      if (t.fifoEffect === 'OPEN_LOT') entra(activo, cant)
      else if (t.fifoEffect === 'CLOSE_LOT' || t.fifoEffect === 'REDUCE_LOT') sale(activo, cant)
      else if (activo && cant) lineas.push({ etiqueta: 'Cantidad', valor: cantidad(cant, activo), tono: 'neutro' })
  }

  if (comision && comisionActivo && t.id !== 'FEE_NETWORK' && t.id !== 'FEE_EXCHANGE') {
    lineas.push({ etiqueta: 'Comisión', valor: `−${cantidad(comision, comisionActivo)}`, tono: 'negativo' })
  }

  // Saldo tras la operación del activo que sale de la wallet.
  const salida = campoDeSalida(t)
  const activoSalida = salida ? texto(c[salida.asset]) : ''
  const cantSalida = salida ? num(c[salida.amount]) : null
  if (salida && saldo !== null && cantSalida && activoSalida) {
    const despues = saldo - cantSalida
    lineas.push({ etiqueta: `Saldo de ${activoSalida} tras la operación`, valor: cantidad(Math.max(despues, 0), activoSalida), tono: despues < 0 ? 'negativo' : 'neutro' })
    if (despues < -1e-9) avisos.push(`No hay saldo suficiente: faltan ${cantidad(-despues, activoSalida)} en esta wallet.`)
  }
  return { lineas, avisos }
}

function efectoFiscal(t: OperationType, preview: ManualTxPreview | null, calculando: boolean): EfectoFiscal {
  const sinEfecto = t.fiscalTreatment === 'NO_TAXABLE_EVENT'
  if (sinEfecto) return { titulo: 'Efecto fiscal', valor: null, tono: 'neutro', detalle: t.badge }

  const titulo = t.fiscalTreatment === 'CAPITAL_GAIN_LOSS' ? 'Ganancia o pérdida estimada'
    : t.fiscalTreatment === 'DEDUCTIBLE_EXPENSE' ? 'Gasto deducible' : 'Rendimiento estimado'
  if (!preview) {
    return { titulo, valor: null, tono: 'neutro', detalle: calculando ? 'Calculando con el FIFO global...' : `${t.badge.replace(/\.$/, '')}. Completa los campos obligatorios para estimarlo.` }
  }

  const efecto = preview.efecto
  // Sin la simulación del motor no se muestra la aproximación: no coincidiría con lo que se guarda.
  if (efecto === null) return { titulo, valor: null, tono: 'neutro', detalle: 'No se pudo calcular con el FIFO global ahora mismo. Se calculará al guardar.' }
  if (t.fiscalTreatment === 'CAPITAL_GAIN_LOSS') {
    const g = efecto?.gananciaPerdidaEur ?? preview.estimatedGainLoss
    if (g == null) return { titulo, valor: null, tono: 'neutro', detalle: t.badge }
    return { titulo, valor: formatEurSigned(g), tono: g > 0.004 ? 'positivo' : g < -0.004 ? 'negativo' : 'neutro', detalle: 'Calculado con el FIFO global, igual que al guardar.' }
  }
  if (t.fiscalTreatment === 'DEDUCTIBLE_EXPENSE') {
    const g = efecto?.gananciaPerdidaEur ?? preview.estimatedGainLoss
    return { titulo, valor: g == null ? null : formatEur(Math.abs(g)), tono: 'neutro', detalle: t.badge }
  }
  // Ingresos (staking, minería...): valor de mercado de lo recibido.
  const valor = efecto?.lotesNuevos[0]?.costeBaseEur ?? preview.newLot?.costBasisEur ?? null
  return { titulo, valor: valor == null ? null : formatEur(valor), tono: 'neutro', detalle: `${t.badge.replace(/\.$/, '')}. Valor de lo recibido en la fecha.` }
}

export function construirResumen({ tipo, campos, preview, calculando, saldo }: EntradaResumen): Resumen {
  const { lineas, avisos } = lineasCartera(tipo, campos, saldo)
  for (const f of preview?.efecto?.faltantes ?? []) {
    const aviso = `Faltan ${cantidad(f.cantidad, f.asset)} en lotes de esta wallet.`
    if (!avisos.some(a => a.startsWith('No hay saldo')) && !avisos.includes(aviso)) avisos.push(aviso)
  }
  return { cartera: lineas, fiscal: efectoFiscal(tipo, preview, calculando), avisos }
}
