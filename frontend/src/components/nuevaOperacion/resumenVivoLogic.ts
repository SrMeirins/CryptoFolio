import type { ManualTxPreview, OperationType } from '../../api/portfolio'
import { formatAmount, formatEur, formatEurSigned } from '../../utils/format'
import { campoDeSalida } from './tiposOperacion'
import { textoComisionMayor, textoSinPrecio } from '../comisionMayor/comisionMayor'

// Resumen en vivo del paso 2 de «Nueva operación» (#551): qué cambia en la
// cartera y qué efecto fiscal tiene, a partir de lo escrito y de la simulación
// del motor FIFO. Función pura: la pantalla solo lo pinta.

export type Tono = 'positivo' | 'negativo' | 'neutro'

export interface LineaCartera {
  etiqueta: string; valor: string; tono: Tono
  /** De qué wallet sale o a cuál llega (#676). */ nota?: string
  /** Se ve junto a lo que entra y sale, no solo en el detalle (#679: comisión en otro activo). */ principal?: boolean
}

export interface EfectoFiscal {
  titulo: string
  /** Importe con signo, o null si no hay (sin efecto, o aún sin calcular). */
  valor: string | null
  tono: Tono
  detalle: string
  /** Lo que no computa (#708): `todo` si es toda la operación; si no, su importe junto al que computa. Siempre a la vista. */
  noComputa?: { todo: boolean; texto: string }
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
  /** Nombre de cada wallet por id, para decir de dónde sale y adónde llega (#676). */
  nombreWallet?: (id: string) => string | null
}

/** Traspaso y retirada (#676): mueven lotes de una wallet a otra; la comisión de red va en el mismo activo. */
export const MUEVE_LOTES = new Set(['TRANSFER', 'WITHDRAW'])

/**
 * Además, la transferencia entre subcuentas (#679): también mueve lotes y su
 * comisión de red tiene efecto fiscal, pero puede ir en otro activo (`fee_asset`).
 */
export const TRASLADA_LOTES = new Set([...MUEVE_LOTES, 'TRANSFER_INTERNAL'])

/** Activo de la comisión de red cuando no es el transferido (#679); '' si no la hay o es el mismo. */
function activoComisionAparte(t: Pick<OperationType, 'id'>, c: Record<string, unknown>): string {
  if (!TRASLADA_LOTES.has(t.id) || MUEVE_LOTES.has(t.id)) return ''
  const fee = num(c.fee_amount)
  const activoFee = texto(c.fee_asset)
  return fee && fee > 0 && activoFee && activoFee !== texto(c.asset) ? activoFee : ''
}

/** Cantidad de `activo` que el motor no encontró en la wallet en la fecha de la operación. */
const faltaEn = (preview: ManualTxPreview | null, activo: string): number =>
  preview?.efecto?.faltantes.filter(f => f.asset.toUpperCase() === activo).reduce((t, f) => t + f.cantidad, 0) ?? 0

const GUARDABLE = 'Puedes guardarla igualmente si falta historial por importar.'
/** Aviso de la comisión en otro activo sin lotes suficientes (#679), o null. */
function avisoComisionAparte(t: Pick<OperationType, 'id'>, c: Record<string, unknown>, preview: ManualTxPreview | null): string | null {
  const activoFee = activoComisionAparte(t, c)
  const falta = activoFee ? faltaEn(preview, activoFee) : 0
  return falta > 1e-9 ? `En esa fecha faltan ${cantidad(falta, activoFee)} en esta wallet para pagar la comisión. ${GUARDABLE}` : null
}

/** Comisión en el activo que sale: también sale de la wallet (traspaso, retirada o una comisión pagada con lo vendido). */
export function comisionEnSalida(t: Pick<OperationType, 'id' | 'fifoEffect'>, c: Record<string, unknown>): number {
  const salida = campoDeSalida(t)
  const fee = num(c.fee_amount)
  if (!salida || !fee || fee <= 0 || t.id === 'FEE_NETWORK' || t.id === 'FEE_EXCHANGE') return 0
  const activoFee = MUEVE_LOTES.has(t.id) ? texto(c.asset) : texto(c.fee_asset)
  return activoFee && activoFee === texto(c[salida.asset]) ? fee : 0
}

/** Importe con signo y el menos tipográfico (−), igual que las cantidades (#551). */
export const conSigno = (v: number): string => formatEurSigned(v).replace(/^-/, '−')

const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v !== '' ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}
const texto = (v: unknown): string => (typeof v === 'string' ? v.toUpperCase() : '')
const cantidad = (n: number, activo: string) => `${formatAmount(n)} ${activo}`.trim()

function lineasCartera(t: OperationType, c: Record<string, unknown>, saldo: number | null, nombreWallet?: (id: string) => string | null): { lineas: LineaCartera[]; avisos: string[] } {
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
    case 'TRANSFER': case 'WITHDRAW': case 'TRANSFER_INTERNAL': {
      // De la de origen sale lo que llega más la comisión; a la de destino llega lo indicado.
      const fee = comisionEnSalida(t, c)
      const de = typeof c.from_wallet === 'string' ? nombreWallet?.(c.from_wallet) : null
      const a = c.to_wallet === '__externa__' ? 'una wallet externa' : typeof c.to_wallet === 'string' ? nombreWallet?.(c.to_wallet) : null
      if (activo && cant) {
        lineas.push({ etiqueta: 'Sale', valor: `−${cantidad(cant + fee, activo)}`, tono: 'negativo', ...(de ? { nota: `de ${de}` } : {}) })
        lineas.push({ etiqueta: 'Entra', valor: `+${cantidad(cant, activo)}`, tono: 'positivo', ...(a ? { nota: `en ${a}` } : {}) })
      }
      break
    }
    case 'DEPOSIT_FIAT':
      entra('EUR', cant); break
    case 'WITHDRAW_FIAT':
      sale('EUR', cant); break
    default:
      if (t.fifoEffect === 'OPEN_LOT') entra(activo, cant)
      else if (t.fifoEffect === 'CLOSE_LOT' || t.fifoEffect === 'REDUCE_LOT') sale(activo, cant)
      else if (activo && cant) lineas.push({ etiqueta: 'Cantidad', valor: cantidad(cant, activo), tono: 'neutro' })
  }

  const activoComisionRed = MUEVE_LOTES.has(t.id) ? activo : comisionActivo
  if (TRASLADA_LOTES.has(t.id) && comision && activoComisionRed) {
    lineas.push({ etiqueta: 'Comisión de red', valor: `−${cantidad(comision, activoComisionRed)}`, tono: 'negativo', ...(activoComisionRed !== activo ? { principal: true } : {}) })
  } else if (comision && comisionActivo && t.id !== 'FEE_NETWORK' && t.id !== 'FEE_EXCHANGE') {
    lineas.push({ etiqueta: 'Comisión', valor: `−${cantidad(comision, comisionActivo)}`, tono: 'negativo' })
  }

  // Saldo tras la operación del activo que sale de la wallet.
  const salida = campoDeSalida(t)
  const activoSalida = salida ? texto(c[salida.asset]) : ''
  const cantSalida = salida ? num(c[salida.amount]) : null
  // Es el saldo actual de la wallet, no el de la fecha de la operación; el aviso de
  // saldo insuficiente va junto al campo de la cantidad (#551).
  if (salida && saldo !== null && cantSalida && activoSalida) {
    const despues = saldo - cantSalida - comisionEnSalida(t, c)
    lineas.push({ etiqueta: `Saldo actual de ${activoSalida}, tras la operación`, valor: cantidad(Math.max(despues, 0), activoSalida), tono: despues < 0 ? 'negativo' : 'neutro' })
  }
  return { lineas, avisos }
}

/**
 * Aviso de saldo insuficiente junto al campo de la cantidad que sale (#551). No
 * bloquea: puede faltar historial por importar. Con la simulación manda el motor,
 * que mira los lotes en la fecha de la operación; sin ella, el saldo actual.
 */
export function avisoSaldo({ tipo, campos, preview, saldo }: Pick<EntradaResumen, 'tipo' | 'campos' | 'preview' | 'saldo'>): string | null {
  const salida = campoDeSalida(tipo)
  const activo = salida ? texto(campos[salida.asset]) : ''
  const cant = salida ? num(campos[salida.amount]) : null
  if (!salida || !activo || !cant) return null
  if (preview?.efecto) {
    const falta = faltaEn(preview, activo)
    // La comisión en otro activo (#679) también puede faltar.
    return falta > 1e-9 ? `En esa fecha faltan ${cantidad(falta, activo)} en esta wallet. ${GUARDABLE}` : avisoComisionAparte(tipo, campos, preview)
  }
  if (saldo === null) return null
  const falta = cant + comisionEnSalida(tipo, campos) - saldo
  return falta > 1e-9 ? `Supera tu saldo actual: faltan ${cantidad(falta, activo)}. ${GUARDABLE}` : null
}

const CALCULANDO = 'Calculando…'

/** Por qué no hay simulación: el motivo del servidor (p. ej. falta el importe) o que se calculará al guardar. */
function motivoSinSimulacion(preview: ManualTxPreview): string {
  const m = preview.motivoSinEfecto
  return m && m !== 'sustituida' ? m : 'No se pudo calcular ahora. Se calculará al guardar.'
}

function efectoFiscal(t: OperationType, c: Record<string, unknown>, preview: ManualTxPreview | null, calculando: boolean): EfectoFiscal {
  // Traspaso y retirada (#676): sin efecto, salvo la comisión de red en el mismo activo, que el motor consume.
  // En la transferencia entre subcuentas (#679), también en otro activo.
  if (TRASLADA_LOTES.has(t.id)) {
    const fee = num(c.fee_amount)
    if (!fee || fee <= 0) return { titulo: 'Efecto fiscal', valor: null, tono: 'neutro', detalle: 'Sin efecto fiscal: los lotes conservan su coste y su fecha de compra.' }
    const titulo = 'Efecto fiscal de la comisión'
    if (!preview) return { titulo, valor: null, tono: 'neutro', detalle: calculando ? CALCULANDO : 'La comisión de red es una transmisión. Completa los campos obligatorios para estimarla.' }
    const g = preview.efecto?.gananciaPerdidaEur
    if (preview.efecto === null || preview.efecto === undefined) return { titulo, valor: null, tono: 'neutro', detalle: motivoSinSimulacion(preview) }
    const activoFee = activoComisionAparte(t, c)
    const transmite = preview.efecto.consumos.some(x => x.tipoFiscal !== 'NONE')
    if (!transmite) {
      // En otro activo la comisión siempre es transmisión (#679): sin consumo es que faltan sus lotes.
      if (activoFee) {
        const falta = faltaEn(preview, activoFee)
        return { titulo, valor: null, tono: 'neutro', detalle: falta > 1e-9
          ? `En esa fecha faltan ${cantidad(falta, activoFee)} en esta wallet: sin esos lotes no se puede calcular la ganancia o pérdida de la comisión.`
          : motivoSinSimulacion(preview) }
      }
      // Con el criterio «Sumar al coste» la comisión no es transmisión: su coste pasa a lo que llega.
      return { titulo, valor: conSigno(0), tono: 'neutro', detalle: 'Con tu criterio de Ajustes, el coste de la comisión se suma al de lo que llega.' }
    }
    const v = g ?? 0
    const detalle = activoFee
      ? `La comisión de red pagada en ${activoFee} es una transmisión de ese activo. Calculado igual que al guardar.`
      : 'La comisión de red pagada con el propio activo es una transmisión. Calculado igual que al guardar.'
    return { titulo, valor: conSigno(v), tono: v > 0.004 ? 'positivo' : v < -0.004 ? 'negativo' : 'neutro', detalle }
  }
  // Compra con EUR y depósito (#676): sin efecto fiscal, pero se ve el coste que tendrá el lote.
  if (t.fiscalTreatment === 'NO_TAXABLE_EVENT' && t.fifoEffect === 'OPEN_LOT') {
    const titulo = 'Coste del lote'
    const coste = preview?.efecto?.lotesNuevos[0]?.costeBaseEur ?? null
    if (coste !== null) return { titulo, valor: formatEur(coste), tono: 'neutro', detalle: t.id === 'DEPOSIT_CRYPTO' ? 'Sin efecto fiscal. Valor de mercado en la fecha: el coste con el que entra el lote.' : 'Sin efecto fiscal. Coste de adquisición del lote, con la comisión.' }
    if (preview && !preview.efecto) return { titulo, valor: null, tono: 'neutro', detalle: motivoSinSimulacion(preview) }
    return { titulo, valor: null, tono: 'neutro', detalle: calculando ? CALCULANDO : 'Sin efecto fiscal. Completa los campos obligatorios para ver el coste del lote.' }
  }
  const sinEfecto = t.fiscalTreatment === 'NO_TAXABLE_EVENT'
  if (sinEfecto) return { titulo: 'Efecto fiscal', valor: null, tono: 'neutro', detalle: t.badge }

  // Fork: sin efecto al recibirlo; el lote entra con coste cero.
  if (t.fiscalTreatment === 'COST_BASIS_ZERO') return { titulo: 'Efecto fiscal', valor: null, tono: 'neutro', detalle: 'Sin efecto fiscal al recibirlo: el lote entra con coste cero.' }
  const generalIncome = t.fiscalTreatment === 'GENERAL_INCOME'
  const titulo = t.fiscalTreatment === 'CAPITAL_GAIN_LOSS' || t.fiscalTreatment === 'DEDUCTIBLE_EXPENSE' ? 'Ganancia o pérdida estimada' : generalIncome ? 'Ganancia estimada (base general)' : 'Rendimiento estimado'
  if (!preview) {
    return { titulo, valor: null, tono: 'neutro', detalle: calculando ? CALCULANDO : 'Completa los campos obligatorios para estimarlo.' }
  }

  const efecto = preview.efecto
  // Sin la simulación del motor no se muestra la aproximación: no coincidiría con lo que se guarda.
  if (!efecto) return { titulo, valor: null, tono: 'neutro', detalle: motivoSinSimulacion(preview) }
  if (t.fiscalTreatment === 'CAPITAL_GAIN_LOSS') {
    const g = efecto.gananciaPerdidaEur ?? preview.estimatedGainLoss
    if (g == null) return { titulo, valor: null, tono: 'neutro', detalle: 'Se calculará al guardar.' }
    // Pérdida no computable (#708, art. 33.5 LIRPF): se separa de lo que
    // computa (GAIN y LOSS, también la comisión pagada en otro activo) y se
    // enseñan las dos; «no computa» va en el título, no solo en el detalle.
    const suma = (tipos: readonly string[]) => efecto.consumos.filter(x => tipos.includes(x.tipoFiscal)).reduce((s, x) => s + x.gananciaPerdidaEur, 0)
    if (efecto.consumos.some(x => x.tipoFiscal === 'NO_COMPUTABLE')) {
      const noComputa = suma(['NO_COMPUTABLE'])
      const porque = t.id === 'GIFT_SENT'
        ? 'la pérdida de una donación no computa'
        : 'una pérdida no computa salvo que la marques como «Pérdida justificada»'
      if (!efecto.consumos.some(x => x.tipoFiscal === 'GAIN' || x.tipoFiscal === 'LOSS')) {
        return { titulo: 'Pérdida que no computa', valor: conSigno(noComputa), tono: 'neutro', noComputa: { todo: true, texto: 'no computa' }, detalle: `No restará del neto ni de la cuota: ${porque}. Calculado igual que al guardar.` }
      }
      const computa = suma(['GAIN', 'LOSS'])
      return {
        titulo: 'Ganancia o pérdida que computa', valor: conSigno(computa),
        tono: computa > 0.004 ? 'positivo' : computa < -0.004 ? 'negativo' : 'neutro',
        noComputa: { todo: false, texto: `${conSigno(noComputa)} no computa` },
        detalle: `Además, ${conSigno(noComputa)} no computa: ${porque}. Calculado igual que al guardar.`,
      }
    }
    return { titulo, valor: conSigno(g), tono: g > 0.004 ? 'positivo' : g < -0.004 ? 'negativo' : 'neutro', detalle: 'Calculado igual que al guardar, con tus lotes en esa fecha.' }
  }
  if (t.fiscalTreatment === 'DEDUCTIBLE_EXPENSE') {
    // Pagar una comisión con cripto es una transmisión: el motor da su ganancia o pérdida, no el gasto.
    const g = efecto.gananciaPerdidaEur ?? null
    const tono = g == null ? 'neutro' as const : g > 0.004 ? 'positivo' as const : g < -0.004 ? 'negativo' as const : 'neutro' as const
    // Devolución de margen (#828): el principal no tiene efecto; solo los intereses se transmiten.
    // Hay intereses si algún consumo tiene efecto, aunque valgan 0 € por no haber precio (#706),
    // o si les faltan lotes (#847): entonces no computan, o computan con coste 0 según Ajustes.
    if (t.id === 'MARGIN_REPAY') {
      const sinLote = efecto.faltantes.find(f => f.efecto === 'sin_computar' || f.efecto === 'coste_cero')
      // Si algún consumo de intereses sí tiene lote (#847), solo falta una parte.
      const parcial = efecto.consumos.some(c => c.tipoFiscal !== 'NONE' && !c.sinLote)
      const principal = 'El principal devuelto no tiene efecto fiscal.'
      if (sinLote?.efecto === 'sin_computar') {
        const faltan = parcial
          ? 'Parte de los intereses no tiene lotes en esta wallet y no computa: puedes elegir que compute con coste 0 en Ajustes, sección Fiscal.'
          : 'Los intereses no tienen lotes en esta wallet y no computan: puedes elegir que computen con coste 0 en Ajustes, sección Fiscal.'
        return { titulo, valor: g == null ? null : conSigno(g), tono, detalle: `${principal} ${faltan} Calculado igual que al guardar.` }
      }
      if (g == null) return { titulo, valor: null, tono, detalle: 'Se calculará al guardar.' }
      const detalle = sinLote
        ? parcial
          ? `${principal} Los intereses valen ${formatEur(efecto.ingresosEur)}; parte de ellos no tiene lotes en esta wallet y computa con coste 0. Calculado igual que al guardar.`
          : `${principal} Los intereses no tienen lotes en esta wallet y computan con coste 0: valen ${formatEur(efecto.ingresosEur)}. Calculado igual que al guardar.`
        : efecto.consumos.some(c => c.tipoFiscal !== 'NONE')
          ? `El principal devuelto no tiene efecto fiscal. Los intereses son una transmisión: valen ${formatEur(efecto.ingresosEur)}. Calculado igual que al guardar.`
          : 'Sin intereses: lo devuelto no supera la deuda y no tiene efecto fiscal. Calculado igual que al guardar.'
      return { titulo, valor: conSigno(g), tono, detalle }
    }
    if (g == null) return { titulo, valor: null, tono: 'neutro', detalle: 'Pagar con cripto es una transmisión. Se calculará al guardar.' }
    return { titulo, valor: conSigno(g), tono, detalle: `Pagar con cripto es una transmisión: la comisión vale ${formatEur(efecto.ingresosEur)}. Calculado igual que al guardar.` }
  }
  // Ingresos (staking, minería...): valor de mercado de lo recibido.
  const valor = efecto.lotesNuevos[0]?.costeBaseEur ?? null
  return { titulo, valor: valor == null ? null : formatEur(valor), tono: 'neutro', detalle: `${generalIncome ? 'Base general: ganancia no derivada de transmisión' : t.badge.replace(/\.$/, '')}. Valor de lo recibido en la fecha.` }
}

export function construirResumen({ tipo, campos, preview, calculando, saldo, nombreWallet }: EntradaResumen): Resumen {
  const { lineas, avisos } = lineasCartera(tipo, campos, saldo, nombreWallet)
  // Sin importe escrito, los euros salen del precio del día: los que da el motor (#551).
  const efecto = preview?.efecto
  if (efecto && num(campos.cost_amount) === null) {
    if (tipo.id === 'SELL_FIAT' && efecto.ingresosEur > 0) lineas.splice(1, 0, { etiqueta: 'Entra', valor: `+${formatEur(efecto.ingresosEur)}`, tono: 'positivo' })
    const coste = efecto.lotesNuevos[0]?.costeBaseEur
    if (tipo.id === 'BUY_FIAT' && coste) lineas.splice(1, 0, { etiqueta: 'Sale', valor: `−${formatEur(coste)}`, tono: 'negativo' })
  }
  const avisoComision = avisoComisionAparte(tipo, campos, preview)
  if (avisoComision) avisos.push(avisoComision)
  // Comisión mayor que lo cobrado (#704): el importe va con su aviso.
  for (const c of efecto?.comisionesMayores ?? []) avisos.push(textoComisionMayor(c))
  // Sin precio de mercado (#706): se valora a 0 € y se avisa.
  for (const o of efecto?.sinPrecio ?? []) avisos.push(textoSinPrecio(o))
  return { cartera: lineas, fiscal: efectoFiscal(tipo, campos, preview, calculando), avisos }
}
