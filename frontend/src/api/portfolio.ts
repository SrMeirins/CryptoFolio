import type { NotificationCategory } from '../constants/notifications'
import { api } from './client'
import type { Currency } from '../utils/format'
// Tipos del módulo fiscal detallado (pages/fiscal/) — viven ahí por ser
// específicos de ese dominio, no en api/portfolio.ts; se importan aquí solo
// para tipar los métodos de red, igual que ya se hacía desde pages/fiscal/
// para el resto de tipos de esta API.
import type {
  FiscalSummary, FiscalEvent, RendimientoEvent, Modelo721, CustodiaWallet721, Regla721, DatosEntidad721,
  YearOverview, Carryforward, BreakdownItem, MonthlyData, OperacionSinPrecio,
} from '../pages/fiscal/types'

// Resultado del motor FIFO (backend/src/modules/fifo/engine.ts). Lo devuelven
// tal cual /fifo/run y, anidado bajo `fifo`, los 3 endpoints de transacción
// manual — antes había 3 copias inline de esta forma en este fichero, una de
// ellas (deleteManualTx) desincronizada (solo 2 de los 4 campos reales).
/** Conversión de restos (#530): varios restos de una wallet a otro activo, una permuta por resto. */
export interface ConversionRestos {
  walletId: string
  timestamp: string
  recibido: string
  items: { asset: string; cantidad: number; recibido: number }[]
}

export interface ConversionRestosPreview {
  recibido: string
  precioRecibidoEur: number | null
  items: { asset: string; cantidad: number; recibido: number; proceedsEur: number | null; costEur: number | null; gainLossEur: number | null }[]
  totalGainLossEur: number | null
}

export interface FifoRunResult {
  lotsCreated:  number
  lotsConsumed: number
  totalGainEur: number
  totalLossEur: number
  /** Operaciones cuya comisión superó lo cobrado (#704). */
  comisionesMayores?: ComisionMayor[]
}

export interface DailyPnlDay {
  date: string
  value: number
  inflow: number
  outflow: number
  netCapitalFlow: number
  capitalIn: number    // depósitos de capital propio del día (sin margen)
  capitalOut: number   // retiradas de capital propio del día (positivo)
  pnl: number
  pct: number | null
  cumulativePct: number
  cumulativeDietzPct: number
  cumulativePeakCapitalPct: number
  complete: boolean
  live: boolean
  /** Coste de lo abierto y EUR neto acumulado al cierre (#507), en la moneda de la serie. */
  cost?: number
  eurNet?: number
}

export interface DailyPnlResponse {
  currency: Currency
  from: string
  to: string
  /** Zona de los días del P&L: la de la aplicación (#389). */
  timezone: string
  refreshing: boolean
  totalPnl: number
  twrPct: number
  dietzPct: number
  peakCapitalPct: number
  days: DailyPnlDay[]
  /** Versión de los datos de los que sale la serie (#739): el refresco incremental solo vale con la misma. */
  serie?: string
  /** Respuesta incremental: `days` empieza en `since`; el resto de campos son los de la serie completa. */
  parcial?: boolean
  // Base del día en curso para recalcularlo con los precios en vivo (#213); null si hoy no está en el rango
  // o si el cierre de ayer aún no está completo (#334).
  today: LiveDayBase | null
  /** Activos con todos sus cierres del rango sobre los necesarios (#334). */
  progreso?: { listos: number; total: number }
  /** Activos en cartera sin ninguna cotización, valorados a 0 € (#838). */
  sinPrecio?: string[]
}

/** Preparación de los históricos de todo el periodo (#334). */
export interface PreparacionHistoricos { completo: boolean; progreso: { listos: number; total: number } }

export interface DayDetailResponse {
  date: string
  currency: Currency
  live: boolean
  complete: boolean
  value: number
  pnl: number
  pct: number | null
  inflow: number
  outflow: number
  contributions: Array<{ asset: string; pnl: number }>   // de mayor a menor aportación
  other: number                                          // operaciones del día y otros
}

export interface IntradayPnlResponse {
  currency: Currency
  from: string
  to: string
  stepMinutes: 15
  totalPnl: number
  twrPct: number
  peakCapitalPct: number  // P&L sobre el máximo capital aportado: el % que se muestra (#353)
  approximate: string[]   // activos valorados con el precio en vivo en toda la ventana
  points: Array<{ at: string; value: number; pnl: number; pct: number; stepPct: number | null; flow: number; capitalIn: number; capitalOut: number; live: boolean }>
  /** Precio de BTC y ETH en cada punto, en la moneda pedida (#510). */
  referencias?: Record<'BTC' | 'ETH', Array<number | null>>
}

export interface LiveDayBase {
  date: string
  previousValue: number              // cierre de ayer, en la moneda de la respuesta
  holdings: Record<string, number>   // tenencias actuales por activo de precio ('EUR' = euros)
  flows: Array<{ asset: string; quantity: number }>  // flujos de capital de hoy (+ entrada, − salida)
  pricesEur: Record<string, number>  // precios que usó el servidor, de respaldo
}

/** Realizado de un activo en un tipo de operación (#527), en EUR. */
export interface RealizedByAsset {
  asset: string
  /** `no_computables` (#708): pérdidas de donaciones y pérdidas sin justificar; cuentan aquí, no en Fiscal. */
  categoria: 'ventas' | 'permutas' | 'comisiones' | 'otros' | 'no_computables'
  operations: number
  net_eur: number
}

export interface IncomeByAsset {
  asset: string
  operations: number
  total_eur: number
}

export interface FifoLot {
  asset: string
  wallet_id: string
  wallet_name: string
  wallet_color: string
  wallet_kind: string
  quantity: string
  cost_basis_eur: string
  avg_price_eur: string
  // Coste y precio medio en USD con el tipo de apertura de cada lote (#174/#175).
  cost_basis_usd?: string | null
  avg_price_usd?: string | null
  /** Fecha media de apertura de los lotes ponderada por coste (#283). */
  avg_opened_at?: string | null
  /** Apertura del lote más antiguo que sigue abierto (#527). */
  first_opened_at?: string | null
}

/** Lote FIFO abierto de un activo (#272), para el panel de detalle de Portfolio. */
export interface OpenLot {
  /** Id del lote: el mismo que `lotId` en el simulador (#528). */
  lot_id: string
  wallet_id: string
  wallet_name: string
  wallet_color: string
  wallet_kind: string
  opened_at: string
  quantity_original: string
  quantity_remaining: string
  price_per_unit_eur: string
  cost_basis_eur: string
  /** Tipo USD por EUR de la fecha de apertura (#174); null si no lo hubo. */
  usd_per_eur: string | null
  source_type: string
  /** Wallet de la que llegó un lote traspasado o reubicado (#528); null si no. */
  source_wallet_name?: string | null
  source_wallet_color?: string | null
}

/** Venta o permuta de un activo, con sus consumos FIFO agrupados (#284). */
export interface AssetSale {
  /** Operación que consumió los lotes (#528), para enlazarla en Historial. */
  txId?: string
  soldAt: string
  kind: 'venta' | 'permuta'
  quantity: number
  priceEur: number
  proceedsEur: number
  gainLossEur: number
}

export interface AssetSales {
  asset: string
  /** Ventas y permutas (una por operación). */
  count: number
  /**
   * Realizado económico en EUR (incluye comisiones pagadas con el activo y las
   * pérdidas no computables, #708): coincide con Fiscal salvo por `noComputableEur`.
   */
  realizedEur: number
  /** Pérdidas no computables incluidas en `realizedEur` (#708): en Fiscal no restan. */
  noComputableEur?: number
  /** Parte del realizado que no viene de ventas ni permutas (comisiones, margen…). */
  otherRealizedEur: number
  lastSaleAt: string | null
  /** Primera adquisición del activo, con lotes ya cerrados (#523). */
  firstAcquiredAt?: string | null
  sales: AssetSale[]
  /** Compras ya vendidas del todo (#528): huecas en el gráfico. */
  closedBuys?: ClosedBuy[]
}

export interface ClosedBuy { openedAt: string; quantity: number; priceEur: number }

/** Marca del estado de la declaración de un ejercicio (#311, #542): revisado, Renta o 721 presentados. */
export interface Declaracion {
  ejercicio: number
  tipo: 'renta' | 'modelo721' | 'revision'
  declaradoEn: string
  cifras: Record<string, number>
  /** Renta y revisión: cifras que han cambiado desde que se marcaron. */
  cambios?: { campo: string; declarado: number; actual: number }[]
}

/** Hito del calendario fiscal (#309). */
export interface FiscalHito {
  id: 'cierre' | 'modelo721' | 'renta'
  ejercicio: number
  titulo: string
  desde: string
  hasta: string
  inicioAproximado: boolean
  estado: 'pasado' | 'en-curso' | 'proximo'
  diasRestantes: number
  diasParaAbrir: number
  progreso: number
  obligado?: boolean | null
  /** Renta y 721: ya presentado (#542). */
  presentado?: boolean
}

export interface FiscalCalendar {
  hoy: string
  hitos: FiscalHito[]
  proximo: FiscalHito
  /** Ventana de 18 meses de la línea del ciclo (#538), del 1 del mes actual al último día del mes 17 después. */
  ventana: { desde: string; hasta: string }
  /** Plazos que tocan la ventana, en orden de fin. */
  ciclo: FiscalHito[]
}

/** Planificador de fin de año (#307). */
export interface FiscalPlanner {
  year: number
  netoAnio: number
  rendimientosAnio: number
  cuotaActual: number
  /** Ganancia realizable este año sin que suba la cuota. */
  colchon: number
  pendienteVigente: number
  caducanEsteAnio: number
  lotes: import('../utils/planificador').PlanLot[]
  /** Activo → última adquisición de los últimos 2 meses (regla de recompra). */
  comprasRecientes: Record<string, string>
}

// Plan de ventas de fin de año (#546).
export interface RendimientoSinPrecio {
  id: string; timestamp: string; operation_type: string; asset: string; amount: string;
  wallet_name: string; historicalPrice: number | null;
}

export interface VentaPlanGuardada { asset: string; walletId: string; walletNombre: string; cantidad: number; precioEur: number | null }
export interface PlanGuardado { ejercicio: number; comisionPct: number; ventas: VentaPlanGuardada[]; archivados: { ejercicio: number; ventas: number }[] }
export interface VentaPlanSimular { asset: string; walletId: string; cantidad: number; precioEur: number }
export type AvisoPlan =
  | { tipo: 'colchon'; exceso: number; cuotaExtra: number }
  | { tipo: 'recompra'; asset: string; compras: string[] }
  | { tipo: 'saldo'; asset: string; walletId: string; pedido: number; disponible: number }
export interface EfectoPlan {
  ventas: { indice: number; asset: string; walletId: string; cantidad: number; cantidadVendida: number; precioEur: number; bruto: number; comision: number; coste: number; resultado: number }[]
  ganancia: number
  perdida: number
  neto: number
  cuotaAntes: number
  cuotaDespues: number
  colchon: number
  avisos: AvisoPlan[]
}

export interface LockedAmount {
  wallet_id:    string
  wallet_name:  string
  wallet_color: string
  asset:        string
  staking_type: string
  lock_kind:    'staking' | 'launchpool'
  locked_amount: string
}

export interface FiscalYear {
  fiscal_year: number
  total_gain_loss_eur: string
  total_gains_eur: string
  total_losses_eur: string
  num_operations: string
}

/** Datos de una entidad custodia al crearla o editarla (#545). */

export interface ImportRecord {
  id: string
  filename: string
  imported_at: string
  /** Exchange del archivo (binance o bitvavo). */
  exchange?: string | null
  row_count: number
  skipped_count: number
  transaction_count: string
  date_from: string | null
  date_to: string | null
  buy_count: string
  sell_count: string
  withdraw_count: string
  deposit_count: string
  /** Zona horaria con que se leyó el CSV, en horas respecto de UTC (#599). */
  desfase_horas?: number
  /** «retiradas»: historial complementario de Binance, sin operaciones propias (#548). */
  tipo?: 'transacciones' | 'retiradas'
}

/** Zona horaria de una importación de Binance (#599). */
export interface EstadoZonaImportacion {
  exchange: string
  desfaseActual: number
  deteccion: { desfaseHoras: number | null; coincidencias: number; muestras: number; confianza: 'alta' | 'baja' | 'sin_datos' }
}

/** Qué cambia al pasar una importación a otra zona horaria (#599). */
export interface ImpactoZonaImportacion {
  desplazadas: number
  respetadas: number
  cambianDia: number
  cambianAnio: number
}

export interface AssetMetadata {
  symbol: string
  name: string
  coingecko_id: string | null
  is_stablecoin: boolean
  binance_eur_pair: string | null
  binance_usdt_pair: string | null
  binance_btc_pair: string | null
  price_source: string
  auto_detected: boolean
  last_price_check: string | null
  /** Tiene lotes abiertos (#337). */
  en_cartera?: boolean
  /** Precio en vivo en EUR y su fuente, si lo hay (#337). */
  precio_actual?: number | null
  fuente_actual?: 'binance' | 'coingecko' | 'coinpaprika' | 'okx' | null
  /** Logo (#449): id de CoinGecko solo para el logo, cómo se fijó y de dónde salió el logo guardado. */
  icon_coingecko_id?: string | null
  icon_id_source?: 'auto' | 'manual' | null
  icon_source?: 'coingecko' | 'local' | 'flag' | null
  /** Uso (#450): operaciones con el activo. */
  operaciones?: number
  /** Último fallo de precio (#450), en memoria del backend. */
  ultimo_fallo?: { source: 'coingecko' | 'coinpaprika' | 'okx'; reason: 'sin-respuesta' | 'sin-precio'; at: string } | null
}

export interface ManualTxPreview {
  warnings: string[]
  priceEur: number | null
  estimatedGainLoss: number | null
  /** Efecto que da el motor FIFO real con la operación dentro (#551); null si no se pudo simular. */
  efecto?: EfectoSimulado | null
  /** Por qué no hay efecto (p. ej. falta el importe en euros); «sustituida» si otra simulación más reciente ocupó el turno. */
  motivoSinEfecto?: string | null
}

/** Lo que genera la operación en el motor FIFO, simulado sin guardar (#551). */
export interface EfectoSimulado {
  gananciaPerdidaEur: number | null
  ingresosEur: number
  costeEur: number
  consumos: { loteAbiertoEn: string; sinLote?: boolean; cantidad: number; costeEur: number; ingresosEur: number; gananciaPerdidaEur: number; tipoFiscal: string }[]
  lotesNuevos: { asset: string; cantidad: number; costeBaseEur: number; precioUnidadEur: number }[]
  /** Por activo (#847): cuánto no tiene efecto fiscal y qué se hizo con el resto. */
  faltantes: { asset: string; cantidad: number; sinEfecto?: number; efecto?: 'ninguno' | 'sin_computar' | 'coste_cero' }[]
  errores: string[]
  /** Comisión mayor que lo cobrado (#704); el texto llega ya en `warnings` de la vista previa. */
  comisionesMayores?: ComisionMayor[]
  /** Activos valorados sin precio de mercado (#706), a 0 €; el texto llega también en `warnings`. */
  sinPrecio?: { asset: string; fecha: string }[]
}

/** Operación cuya comisión superó lo cobrado (#704): activo, día (YYYY-MM-DD) y exceso. */
export interface ComisionMayor { asset: string; fecha: string; excesoEur: number }

/** Campos de una importada tal como se importaron (#378), en el formato de la API. */
export interface ImportOriginal {
  operation_type: string; timestamp: string; asset: string | null
  amount: string | number | null; amount_net: string | number | null
  cost_asset: string | null; cost_amount: string | number | null; price_per_unit: string | number | null
  fee_asset: string | null; fee_amount: string | number | null
  wallet_id: string; destination_wallet_id: string | null; destination_pending: boolean
}

export interface Transaction {
  id: string
  operation_type: string
  timestamp: string
  asset: string
  amount: string
  amount_net: string
  cost_asset: string | null
  cost_amount: string | null
  price_per_unit: string | null
  // USD por EUR en la fecha de la operación (#175), para mostrar importes en EUR en dólares.
  usd_per_eur?: number | string | null
  fee_asset: string | null
  fee_amount: string | null
  /** Comisión que el exchange ya incluye en el coste (#415); solo informativa. */
  included_fee_asset?: string | null
  included_fee_amount?: string | null
  /** Operación de origen si la comisión va incluida en el precio y el CSV no la desglosa (#431). */
  fee_in_price?: string | null
  wallet_id: string
  wallet_name: string
  wallet_color: string
  wallet_kind: string
  account: string | null
  notes: string | null
  manually_added: boolean
  /** Importada editada a mano (#378): campos tal como se importaron; null si no se ha editado. */
  original_import: ImportOriginal | null
  created_at: string
  destination_wallet_id: string | null
  /** Retiro sin wallet de destino asignada (#724). */
  destination_pending?: boolean
  destination_wallet_name: string | null
  destination_wallet_color: string | null
  linked_tx_id: string | null
  linked_tx_timestamp: string | null
  linked_tx_operation_type: string | null
  linked_tx_amount: string | null
  linked_tx_asset: string | null
  /** Comisiones agrupadas con esta compra o venta (#371); vacío si no hay o no se agrupa. */
  grouped_fees: GroupedFee[]
  /** En una comisión: la compra o venta a la que pertenece, si se pudo emparejar (#371). */
  fee_parent_id: string | null
  /** Importación de origen y hash on-chain, para la trazabilidad (#349). */
  import_id: string | null
  import_filename: string | null
  tx_hash: string | null
  /** «Pérdida justificada» (#708): solo en una pérdida (LOST), la hace computar en Fiscal. */
  perdida_justificada?: boolean
  /** En un depósito de cripto: la salida del traspaso del que es la llegada (#681), si está registrada. */
  traspaso_salida_id?: string | null
  traspaso_origen_wallet_name?: string | null
  /** En una salida emparejada: su llegada y lo que no llegó sin estar apuntado como comisión (#681). */
  traspaso_llegada_id?: string | null
  comision_implicita?: number | null
  /** Valor en EUR de la operación en su fecha (#346); null si no hay precio. */
  value_eur: number | null
  value_source: ValuationSource
  /** Valor en EUR de la comisión; null si no hay comisión o no tiene precio. */
  fee_value_eur: number | null
  fee_value_source: ValuationSource | null
}

/**
 * Origen del valor de una transacción (#346): coste explícito en EUR, motor
 * FIFO (la cifra de Fiscal), estimación con el cierre diario, o sin precio.
 */
export type ValuationSource = 'coste' | 'fifo' | 'estimado' | 'sin_precio'

/** Entradas y salidas de valor de lo filtrado; USD es null si falta algún tipo de cambio. */
export interface TransactionFlows {
  EUR: { entradas: number; salidas: number }
  USD: { entradas: number; salidas: number } | null
}

/** Comisión agrupada dentro de su compra o venta (#371). */
export interface GroupedFee {
  id: string
  asset: string
  amount: string
  value_eur: number | null
  value_source: ValuationSource
}

/** Detalle con trazabilidad de una transacción (#373). */
/** Filas originales del CSV (#374): columnas en el orden del archivo y valores como texto. */
export interface OriginalRows {
  columns: string[]
  rows: string[][]
}

/** Papel de un consumo FIFO (#405), espejo de modules/history/consumptionRole.ts. */
/** Qué pasa con el valor de un pago de comisión (#669), calculado en modules/history/consumptionRole.ts. */
export type FeePaymentEffect = 'coste' | 'obtenido' | 'aparte'

export type ConsumptionRole =
  | 'traslado' | 'comision_red' | 'venta' | 'permuta' | 'comision' | 'perdida' | 'donacion'
  | 'devolucion_margen' | 'intereses_margen' | 'reubicacion' | 'otro'

export interface TransactionDetail {
  transaction: Transaction
  fifo: {
    /** De dónde salen sus unidades: lotes que consume. */
    consumed: {
      id: string; lot_id: string; asset: string; wallet_name: string; opened_at: string
      origin: { id: string; operation_type: string; timestamp: string }
      quantity: number | null; cost_eur: number | null; proceeds_eur: number | null; gain_loss_eur: number | null
      fiscal_event_type: 'GAIN' | 'LOSS' | 'NONE' | 'NO_COMPUTABLE'
      /** Papel del consumo en esta operación y destino de un traslado (#405). */
      role: ConsumptionRole; destination_name: string | null
      /** Parte sin lote computada con coste 0 (#709): no hay compra detrás. */
      sin_lote?: boolean
      /** Pago de comisión (#669): qué pasa con su valor; null en otro papel. */
      fee_payment?: FeePaymentEffect | null
      /** Vida del lote consumido (#556): cantidad y todas las operaciones que lo usaron, esta incluida. */
      lot: LotLife
    }[]
    /** Totales de los consumos con efecto fiscal. */
    totals: { cost_eur: number; proceeds_eur: number; gain_loss_eur: number }
    /** Adónde van: lotes que abre y quién los consumió después. */
    opened: {
      id: string; asset: string; wallet_name: string; opened_at: string; is_closed: boolean
      quantity_original: number | null; quantity_remaining: number | null; price_per_unit_eur: number | null; fee_eur: number | null
      /** Operación que abrió el lote de origen de un traslado (#405); null si el lote nace en esta operación. */
      source: { id: string; operation_type: string; timestamp: string } | null
      /** Cadena real del lote (#556): de la operación que abrió el primero a esta. */
      chain: LotChainStep[]
      consumed_by: (LotUse & { proceeds_eur: number | null })[]
    }[]
  }
  origin: {
    import: { id: string; filename: string; exchange: string; imported_at: string } | null
    /** Filas del archivo que agrupa la transacción (p. ej. fills parciales). */
    source_rows: number
    /** Las filas tal como venían en el CSV (#374); null si se importó antes. */
    original_rows: OriginalRows | null
  }
  onchain: { tx_hash: string | null; address: string | null; network: string | null; tx_url: string | null; address_url: string | null }
  fiscal_years: number[]
  /** Activos valorados a 0 € por falta de precio de mercado en el último recálculo (#706). */
  sin_precio?: string[]
  /** Activos con lotes insuficientes en el último recálculo (#709), con lo que faltaba. */
  lotes_insuficientes?: { asset: string; missing: number; sin_efecto?: number; coste_cero: boolean; sin_computar: boolean }[]
  /** Traspaso emparejado (#693): el rol de esta operación y la otra punta; null si no está emparejada. */
  traspaso?: {
    rol: 'llegada' | 'salida'
    comision_implicita: number
    con: { id: string; operation_type: string; timestamp: string; amount: number | null; asset: string; wallet_name: string }
  } | null
  /** Desglose fiscal de cada consumo con efecto fiscal (#556), con la misma lógica que Fiscal. */
  fiscal: FiscalBreakdownRow[]
  /** Lotes lógicos que toca la operación (#556): uno por compra original, con sus traspasos fundidos. */
  lots: LogicalLot[]
}

/** Paso del recorrido de un lote lógico (#556): lo abre, lo traspasa o lo reubica el FIFO global. */
export interface LogicalRouteStep {
  transaction_id: string; operation_type: string; timestamp: string
  kind: 'origen' | 'traspaso' | 'reubicacion'
  from_wallet: string | null; to_wallet: string; quantity: number
}

/** Uso de verdad de un lote lógico (#556): con efecto fiscal o una salida sin efecto; nunca un traspaso. */
export interface LogicalLotUse {
  transaction_id: string; operation_type: string; tx_asset: string | null; timestamp: string
  tx_wallet_name: string | null; quantity: number; gain_loss_eur: number | null
  fiscal_event_type: 'GAIN' | 'LOSS' | 'NONE' | 'NO_COMPUTABLE'; role: ConsumptionRole; destination_name: string | null
  /** Pago de comisión (#669): qué pasa con su valor; null en otro papel. */
  fee_payment?: FeePaymentEffect | null
}

/** Lote lógico (#556): lo que adquirió una operación, esté donde esté. */
export interface LogicalLot {
  root_lot_id: string
  /** Lotes físicos del árbol: los enlaces del diagrama llevan a su lote lógico. */
  lot_ids: string[]
  asset: string
  acquired_at: string
  origin: { transaction_id: string; operation_type: string; timestamp: string; wallet_name: string }
  quantity: number
  remaining_by_wallet: { wallet_name: string; quantity: number }[]
  remaining: number
  used: number
  route: LogicalRouteStep[]
  uses: LogicalLotUse[]
  /** Adquirido = sin usar + usado, salvo redondeo. */
  consistent: boolean
}

/** Paso de la cadena de un lote (#556): el lote, su wallet y la operación que lo abrió. */
export interface LotChainStep {
  lot_id: string; wallet_name: string; quantity: number | null
  transaction_id: string; operation_type: string; timestamp: string
  /** Cómo llegó a su wallet: abierto ahí, por un traspaso o reubicado por el FIFO global. */
  kind?: 'origen' | 'traspaso' | 'reubicacion'
}

/** Una operación que usó unidades de un lote (#556). */
export interface LotUse {
  /** Id del consumo FIFO; clave estable aunque dos usos sean iguales. */
  consumption_id?: string
  transaction_id: string; operation_type: string; tx_asset?: string | null; timestamp: string
  /** Wallet de la operación que consume: con el FIFO global puede no ser la del lote. */
  tx_wallet_name?: string | null
  quantity: number | null; gain_loss_eur?: number | null
  fiscal_event_type: 'GAIN' | 'LOSS' | 'NONE' | 'NO_COMPUTABLE'; role: ConsumptionRole; destination_name: string | null
}

/** Uso de un lote FIFO (#556). */
export interface LotLife {
  quantity_original: number | null; quantity_remaining: number | null
  /** Cadena real del lote: de la operación que abrió el primero a la que abrió este. */
  chain: LotChainStep[]
  consumed_by: LotUse[]
}

/** Valor y gastos de transmisión y de adquisición de un consumo (#556): transmisión - gastos - adquisición - gastos = resultado. */
export interface FiscalBreakdownRow {
  consumption_id: string; asset: string; quantity: number
  /** null en la parte sin lote computada con coste 0 (#709). */
  acquired_at: string | null
  transmission_eur: number; transmission_fees_eur: number
  acquisition_eur: number; acquisition_fees_eur: number
  gain_loss_eur: number
  /** Pérdida no computable (#708): resultado real que en Fiscal no resta. */
  no_computable?: boolean
}

/** Importe en ambas monedas (#376): el cambio EUR ↔ USD no pide nada nuevo. */
export interface Money { EUR: number; USD: number }
export const STATS_CATEGORIES = ['compras', 'ventas', 'otras_salidas', 'ingresos', 'transferencias', 'otros'] as const
export type StatsCategory = typeof STATS_CATEGORIES[number]
export type ByCategory = Record<StatsCategory, number>

/** Estadísticas del Historial sobre lo filtrado (#376). */
export interface HistoryStats {
  totals: {
    ops: number; unique_assets: number; manual: number
    fiat_buys: number; invested: Money
    /** Fiat recibido al vender cripto (#403): Invertido menos esto es el neto. */
    recovered: Money
    sells: number; sold: Money
    /** Resultado (G/P) de las ventas según el FIFO (#403). */
    sold_gp: Money
    /** Ventas por lo que se recibe a cambio (#403). */
    sold_by_counterpart: Record<SaleCounterpart, { ops: number; value: Money }>
    /** Stablecoin pasada a fiat (#407): no se suma a Ventas. */
    stable_to_fiat: { ops: number; value: Money }
    /** Fiat retirado al banco o a tarjeta y depositado (#407). */
    withdrawn_ops: number; withdrawn: Money; deposited: Money
    income_ops: number; income: Money; income_sin_valor: number
    fee_ops: number; fees: Money; fees_sin_valor: number
    /** De ellas, incluidas en el coste de la compra (#415). */
    fees_included: { ops: number; value: Money }
    /** Con la comisión incluida en el precio, sin cifra en el CSV (#431): no suman. */
    fees_in_price_ops: number
  }
  chart: {
    granularity: 'day' | 'month' | 'year'; from: string; to: string
    buckets: { periodo: string; ops: ByCategory; valor: { EUR: ByCategory; USD: ByCategory } }[]
  }
  /** Rankings: sobre lo filtrado con fechas; sin ellas, el último año. */
  rankings_periodo: 'filtrado' | 'ultimo_anio'
  top_assets: { asset: string; ops: number; volume: Money }[]
  fees_by_asset: { asset: string; ops: number; amount: number; value: Money }[]
  /** Total de los rankings (#555): base del porcentaje de cada fila. */
  rankings_total: { ops: number; fees: Money }
  /** Operativa de margen (#403): si el resumen la incluye y cuántas operaciones (y ventas) son de margen. */
  margin: { included: boolean; ops: number; sells: number }
  /** Importe de cada tarjeta por periodo del gráfico (#407). */
  series: { periodo: string; valor: Record<SummaryCard, Money> }[]
}

/** Tarjetas del resumen del Historial (#407), espejo de modules/history/summaryCards.ts. */
export const SUMMARY_CARDS = ['invertido', 'retirado', 'ventas', 'ingresos', 'comisiones'] as const
export type SummaryCard = typeof SUMMARY_CARDS[number]

export const SALE_COUNTERPARTS = ['fiat', 'stablecoin', 'cripto'] as const
export type SaleCounterpart = typeof SALE_COUNTERPARTS[number]

/** Zona horaria efectiva de la aplicación (#388). */
export interface TimezoneInfo {
  timezone: string
  /** De dónde sale: el ajuste guardado, la variable APP_TIMEZONE o la de por defecto. */
  source: 'ajuste' | 'variable' | 'defecto'
  /** Ajuste guardado que no es una zona válida y se ha ignorado. */
  invalidSetting: string | null
  default: string
}

/** Saldo corrido de un activo en el Historial (#380). */
export interface RunningBalance {
  asset: string
  wallet_id: string | null
  /** Saldo actual: cuadra con Portfolio. */
  current: number
  /** Saldo tras cada fila pedida; `missing`: lo que faltaba en lotes (hueco). */
  rows: { id: string; balance: number; missing: number | null }[]
  /** Operaciones con hueco en todo el historial del activo y la más antigua. */
  shortfalls: { count: number; first_id: string | null }
}

/** Vista guardada del Historial (#369): filtros y orden con los nombres de la API. */
export interface SavedView {
  id: string
  nombre: string
  predeterminada: boolean
  filtros: Record<string, string>
}

export interface TransactionFacets {
  accounts: string[]
  assets: string[]
  types: string[]
  /** Años con transacciones en la zona de la app, ascendentes (#382). */
  years: number[]
}

export interface SimulatedLot {
  lotId:             string
  walletName:        string
  openedAt:          string
  qtyAvailable:      number
  qtyConsumed:       number
  costBasisConsumed: number
  pricePerUnit:      number
  proceedsEur:       number
  /** Comisión de venta atribuida al lote (#279). */
  feeEur:            number
  /** El lote solo se vende en parte. */
  partial:           boolean
  gainLossEur:       number
}

/** Tramo del IRPF que atraviesa la venta (#279); negativo si la venta reduce la base. */
export interface TramoMarginal { tipo: number; desde: number; hasta: number; base: number; cuota: number }

export interface SimulationResult {
  asset:          string
  quantity:       number
  priceEur:       number
  feePct:         number
  /** Wallet donde se simula la venta: limita la cantidad; el coste sigue el FIFO global (#476). */
  walletId:       string
  wallets:        Array<{ walletId: string; walletName: string; quantity: number }>
  totalProceeds:  number   // bruto
  totalFee:       number
  netProceeds:    number   // bruto − comisión
  totalCostBasis: number
  totalGain:      number
  totalLoss:      number
  netGainLoss:    number
  irpfEstimate:   number
  /** IRPF marginal sobre la base del ahorro del ejercicio (#279). */
  irpf: { year: number; baseAntes: number; baseDespues: number; marginal: number; desglose: TramoMarginal[] }
  /** Compras reales del activo en los 2 meses anteriores (regla de recompra). */
  recompra: { aviso: boolean; comprasRecientes: string[] }
  /** Importe neto de comisión menos el IRPF que genere (#280). */
  netoEnMano:     number
  /** Ganancia o pérdida tras comisión e IRPF (un ahorro de IRPF reduce la pérdida). */
  resultadoNeto:  number
  lotsConsumed:   SimulatedLot[]
}

export interface SimulationCurvePoint { price: number; netGainLoss: number; irpf: number; netoEnMano: number; resultadoNeto: number }

// Forma mínima común de wallet que necesita el wizard de operaciones
// (constants/operations.ts la consume para el selector). La pantalla de
// gestión de wallets (pages/settings/wallets/) necesita un tipo más
// completo (con addresses/notes/is_default) — ver WalletFull más abajo.
// Ambas queries comparten la queryKey 'wallets', así que React Query
// cachea/deduplica entre ambas aunque los tipos no coincidan.
export interface Wallet {
  id:        string
  name:      string
  type:      string
  color:     string
  is_system: boolean
}

export interface WalletAddressSyncDetail {
  asset: string
  onchain_balance: number | null
  expected_balance: number
  checked_at: string
  status: 'ok' | 'discrepancy' | 'error'
  /** Motivo del fallo (#336). */
  error?: string | null
  /** Qué significa y qué hacer (#336). */
  diagnostico?: DiagnosticoVerificacion
}

export interface DiagnosticoVerificacion {
  tipo: 'ok' | 'discrepancia' | 'api_key' | 'contrato' | 'sin_proveedor' | 'red'
  nivel: 'ok' | 'aviso' | 'error' | 'info'
  mensaje: string
  accion: string | null
  enlace: string | null
}

export interface WalletAddress {
  id: string
  network_name: string | null
  network_native_asset: string | null
  custom_network: string | null
  address: string | null
  explorer_url: string | null
  sync_status: 'ok' | 'discrepancy' | 'error' | 'pending'
  sync_details: WalletAddressSyncDetail[]
}

// Forma completa de wallet (con direcciones) que usa la pantalla de
// gestión de wallets — la lista `Wallet[]` de arriba es la forma mínima
// que consumen selectores/wizards.
export interface WalletFull {
  id: string
  name: string
  type: string
  is_system: boolean
  is_default: boolean
  color: string
  notes: string | null
  addresses: WalletAddress[]
}

// Cobertura temporal por exchange (#328)
export interface TramoCobertura {
  desde: string
  hasta: string
  transacciones: number
  importaciones: { importId: string | null; archivo: string; nuevo: boolean; desde: string; hasta: string }[]
}
export interface HuecoCobertura { desde: string; hasta: string; dias: number; revisionId: string | null }
export interface CoberturaExchange {
  exchange: 'binance' | 'bitvavo'
  desde: string
  hasta: string
  tramos: TramoCobertura[]
  huecos: HuecoCobertura[]
  pendiente: HuecoCobertura | null
  meses: { mes: string; n: number }[]
  /** Retiradas complementarias de Binance (#548); null si no hay retiros que cubrir. */
  retiradas?: CoberturaRetiradas | null
  /** Actividad por cuenta del exchange (#549). */
  cuentas?: CuentaCobertura[]
  /** Instante de la última importación de transacciones (#549). */
  ultimaImportacion?: string | null
}
export interface CuentaCobertura { cuenta: string; desde: string; hasta: string; transacciones: number; meses: { mes: string; n: number }[] }
export interface CoberturaRetiradas {
  estado: 'completa' | 'parcial' | 'falta'
  retiros: number
  sinCubrir: number
  importaciones: { importId: string; archivo: string; desde: string; hasta: string }[]
}
export type TipoEncaje = 'primera' | 'rellena' | 'rellena_parte' | 'deja_hueco' | 'al_dia' | 'avanza'
export interface CambioEncaje { tipo: TipoEncaje; exchange: 'binance' | 'bitvavo'; desde: string; hasta: string; dias: number }

export interface Network {
  id: string
  name: string
  native_asset: string
  explorer_url: string | null
  explorer_tx_url?: string | null
  tokens: { id: string; asset: string }[]
}

export interface FieldDefinition {
  name: string
  label: string
  required: boolean
  auto?: boolean
  type: 'asset' | 'number' | 'wallet' | 'datetime' | 'text' | 'select' | 'boolean'
  placeholder?: string
  hint?: string
  options?: { value: string; label: string }[]
}

export interface OperationType {
  id: string
  category: string
  label: string
  description: string
  helper: string
  fiscalHelper: string
  fiscalTreatment: string
  fifoEffect: string
  fields: FieldDefinition[]
  example?: string
  badge: string
  badgeColor: 'green' | 'red' | 'blue' | 'gray' | 'amber'
  /** Solo para editar importadas; no se ofrece al crear (#394). */
  editOnly?: boolean
  /** Tipo de la base de datos con el que se guarda, si no es el propio id (#676: «Traspaso» se guarda como WITHDRAW). */
  savedAs?: string
}

/** Activo del catálogo de CoinGecko (#677). */
export interface ActivoCatalogo { id: string; symbol: string; name: string; rank: number | null }

export interface CategoryMeta { label: string; description: string; icon: string }

export interface CatalogData {
  categories: Record<string, CategoryMeta>
  operations: OperationType[]
}

export interface FiatBalance {
  wallet_id: string
  wallet_name: string
  wallet_color: string
  wallet_kind: string
  asset: string
  balance: string
}

/** Escala del ahorro de un ejercicio (#452). `hasta` null en el último tramo. */
export interface EscalaAhorro {
  ejercicio: number
  personalizada: boolean
  tramos: { hasta: number | null; tipo: number; tipoOficial: number }[]
}

export interface Notification {
  id: string
  type: 'error' | 'warning' | 'info'
  category: string
  message: string
  count?: number
  /** Operación a la que lleva el aviso en Historial (#709). */
  txId?: string
}

/** Aviso con su estado según las preferencias (#447): silenciado por categoría o descartado. */
export interface NotificationWithState extends Notification {
  categoryKey: NotificationCategory | null
  muted: boolean
  dismissed: boolean
}

/**
 * Respuesta de una escritura manual (#713): se guardó y el FIFO se recalcula en
 * segundo plano; el avance se sigue en GET /fifo/estado. `id`, la operación
 * guardada (alta, edición, restauración), para pedir sus avisos al terminar.
 */
export interface RespuestaEscritura {
  success: boolean
  recalculando: boolean
  id?: string
}

export type EstadoRecalculo =
  | { estado: 'ok' }
  | { estado: 'en-curso'; fase: 'precios' | 'fifo'; done: number; total: number }
  | { estado: 'fallido' }

export const portfolioApi = {
  getLots: () => api.get<FifoLot[]>('/fifo/lots'),
  getLockedAmounts: () => api.get<LockedAmount[]>('/fifo/locked'),
  getOpenLots: (asset: string) => api.get<{ asset: string; lots: OpenLot[] }>(`/v1/fifo/lots/${encodeURIComponent(asset)}`),
  getAssetSales: (asset: string) => api.get<AssetSales>(`/v1/fifo/sales/${encodeURIComponent(asset)}`),
  getFiatBalances: () => api.get<FiatBalance[]>('/fifo/fiat-balances'),
  // Rentas en especie por activo (staking, airdrops...), en EUR al recibirlas (#527).
  getRealizedByAsset: () => api.get<RealizedByAsset[]>('/fifo/realized-by-asset'),
  getIncomeByAsset: () => api.get<IncomeByAsset[]>('/fifo/income-by-asset'),
  getFiscalSummary: () => api.get<FiscalYear[]>('/fifo/summary'),
  runFifo: () => api.post<{ success: boolean } & FifoRunResult>('/fifo/run'),
  getLivePrices: () => api.get<Record<string, number>>('/prices/live'),
  /** Precio del día; `price_eur` es null si ninguna fuente lo tiene (nunca 0). */
  /** Precio del día; con `coingeckoId`, el de ese activo del catálogo (#677). */
  getHistoricalPrice: (asset: string, date: string, coingeckoId?: string) =>
    api.get<{ asset: string; date: string; price_eur: number | null; source: string | null }>(
      `/prices/historical?asset=${encodeURIComponent(asset)}&date=${encodeURIComponent(date)}${coingeckoId ? `&coingeckoId=${encodeURIComponent(coingeckoId)}` : ''}`),
  /** Búsqueda en el catálogo de CoinGecko (#677): una consulta por acción explícita, nunca al teclear. */
  buscarCatalogo: (q: string) => api.get<{ resultados: ActivoCatalogo[] }>(`/prices/catalogo?q=${encodeURIComponent(q)}`),
  /** Saldo por activo y wallet, de una vez (#551). */
  getSaldosWallet: () => api.get<{ asset: string; wallet_id: string; saldo: number }[]>('/v1/saldos-wallet'),
  getImports: () => api.get<ImportRecord[]>('/imports'),
  deleteImport: (id: string) => api.delete<{ success: boolean; fifoError?: string }>(`/imports/${id}`),
  // Zona horaria de una importación de Binance (#599).
  getZonaHoraria: (id: string) => api.get<EstadoZonaImportacion>(`/imports/${encodeURIComponent(id)}/zona-horaria`),
  getImpactoZonaHoraria: (id: string, desfase: number) =>
    api.get<ImpactoZonaImportacion>(`/imports/${encodeURIComponent(id)}/zona-horaria/impacto?desfase=${desfase}`),
  setZonaHoraria: (id: string, desfaseHoras: number) =>
    api.post<ImpactoZonaImportacion & { copiaPrevia: string }>(`/imports/${encodeURIComponent(id)}/zona-horaria`, { desfaseHoras }),
  getAssets: () => api.get<AssetMetadata[]>('/settings/assets'),
  createAsset: (data: Partial<AssetMetadata>) => api.post<{ success: boolean; symbol: string }>('/settings/assets', data),
  updateAsset: (symbol: string, data: Partial<AssetMetadata>) => api.put<{ success: boolean }>(`/settings/assets/${symbol}`, data),
  // Corrige el logo (#449): id de CoinGecko solo para el logo; null vuelve al automático.
  // Reintenta los precios de CoinGecko y del respaldo (#450); 429 si se repite antes de un minuto.
  retryPrices: () => api.post<{ success: boolean }>('/settings/assets/retry-prices', {}),
  setAssetIconId: (symbol: string, id: string | null) => api.put<{ success: boolean }>(`/settings/assets/${encodeURIComponent(symbol)}/icon-id`, { id }),
  deleteAsset: (symbol: string) => api.delete<{ success: boolean }>(`/settings/assets/${symbol}`),
  detectPairs: (symbol: string) => api.post<AssetMetadata>(`/settings/assets/${symbol}/detect`, {}),
  detectAllPairs: () => api.post<{ detected: number; failed: number; total: number }>('/settings/assets/detect-all', {}),
  testPair: (pair: string) => api.post<{ exists: boolean; price?: number }>('/settings/pairs/test', { pair }),
  testCoinGeckoId: (id: string) => api.get<{ id: string; price_eur: number | null; valid: boolean }>(`/settings/coingecko/test?id=${encodeURIComponent(id)}`),
  updateCoinGeckoId: (symbol: string, coingecko_id: string) => api.put<{ symbol: string; coingecko_id: string; price_eur: number }>(`/settings/assets/${symbol}/coingecko-id`, { coingecko_id }),
  searchCoinGecko: (symbol: string) => api.get<{ found: boolean; coingecko_id?: string; price_eur?: number }>(`/settings/coingecko/search?symbol=${encodeURIComponent(symbol)}`),
  previewManualTx: (data: Record<string, unknown>, signal?: AbortSignal) =>
    api.post<ManualTxPreview>('/transactions/manual/preview', data, undefined, signal),
  // Escrituras manuales (#713): responden al guardar, sin esperar al FIFO.
  previewConversionRestos: (data: ConversionRestos) =>
    api.post<ConversionRestosPreview>('/v1/transactions/conversion-restos/preview', data),
  createConversionRestos: (data: ConversionRestos) =>
    api.post<RespuestaEscritura>('/v1/transactions/conversion-restos', data),
  // `claveIdempotencia` (#713): la misma en cada reintento del mismo alta, para no duplicarla.
  createManualTx: (data: Record<string, unknown>, claveIdempotencia?: string) =>
    api.post<RespuestaEscritura>('/transactions/manual', data, claveIdempotencia ? { 'Idempotency-Key': claveIdempotencia } : undefined),
  updateManualTx: (id: string, data: Record<string, unknown>) =>
    api.put<RespuestaEscritura>(`/transactions/${id}`, data),
  /**
   * Marca o desmarca una pérdida (LOST) como justificada (#708): solo así computa.
   * Recalcula en la misma transacción y responde al terminar: si falla, no se guarda.
   */
  setPerdidaJustificada: (id: string, justificada: boolean) =>
    api.patch<{ success: boolean; fifo: FifoRunResult | null; fifoError?: string }>(`/transactions/${encodeURIComponent(id)}/perdida-justificada`, { justificada }),
  /** Asigna el destino de un retiro pendiente (#724): una wallet propia o `__external__`, `__gift__` o `__lost__`. */
  asignarDestino: (id: string, destino: string) =>
    api.patch<{ success: boolean; fifo: FifoRunResult | null; fifoError?: string }>(`/transactions/${encodeURIComponent(id)}/destino`, { destino }),
  deleteManualTx: (id: string) =>
    api.delete<RespuestaEscritura>(`/transactions/${id}`),
  /** Avisos de una operación guardada en el último recálculo (#704, #706, #713). */
  getAvisosOperacion: (id: string) =>
    api.get<{ avisos: string[] }>(`/fifo/avisos/${encodeURIComponent(id)}`),
  /** Saldo corrido de un activo (#380) para las filas `ids` de la página. */
  getRunningBalance: (params: { asset: string; wallet_id?: string; ids: string[]; group_fees: boolean }) => {
    const qs = new URLSearchParams({ asset: params.asset, ids: params.ids.join(','), group_fees: String(params.group_fees) })
    if (params.wallet_id) qs.set('wallet_id', params.wallet_id)
    return api.get<RunningBalance>(`/v1/historial/saldos?${qs.toString()}`)
  },
  /** Devuelve una importada editada a sus valores importados (#378). */
  restoreTransaction: (id: string) =>
    api.post<RespuestaEscritura>(`/v1/transactions/${encodeURIComponent(id)}/restaurar`, {}),
  getTransactions: (params?: Record<string, string | undefined>, currency: Currency = 'EUR') => {
    const filtered = params
      ? Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined) as [string, string][])
      : {}
    if (currency !== 'EUR') filtered.currency = currency
    const qs = Object.keys(filtered).length ? '?' + new URLSearchParams(filtered).toString() : ''
    return api.get<{
      transactions: Transaction[]; total: number; flows: TransactionFlows; limit: number; offset: number
      /** Si las comisiones van agrupadas con su operación (#371). */
      grouped_fees?: boolean
      currency?: Currency
    }>(`/transactions${qs}`)
  },
  getTransactionFacets: () => api.get<TransactionFacets>('/transactions/facets'),
  // Detalle con trazabilidad de una transacción (#373).
  getTransactionDetail: (id: string) => api.get<TransactionDetail>(`/v1/transactions/${encodeURIComponent(id)}/detalle`),
  // Vistas guardadas del Historial (#369).
  getSavedViews: () => api.get<{ vistas: SavedView[] }>('/v1/historial/vistas'),
  createSavedView: (body: { nombre: string; predeterminada: boolean; filtros: Record<string, string>; sustituir?: boolean }) =>
    api.post<{ vista: SavedView; sustituida: boolean }>('/v1/historial/vistas', body),
  updateSavedView: (id: string, body: { nombre?: string; predeterminada?: boolean; filtros?: Record<string, string> }) =>
    api.put<{ vista: SavedView }>(`/v1/historial/vistas/${encodeURIComponent(id)}`, body),
  deleteSavedView: (id: string) => api.delete<void>(`/v1/historial/vistas/${encodeURIComponent(id)}`),
  /** Estadísticas del Historial sobre lo filtrado (#376): mismos parámetros que la lista, sin paginación. */
  getHistoryStats: (params: Record<string, string>) =>
    api.get<HistoryStats>(`/v1/historial/estadisticas?${new URLSearchParams(params).toString()}`),
  getWallets: () => api.get<Wallet[]>('/wallets'),
  getWalletsFull: () => api.get<WalletFull[]>('/wallets'),
  getCatalog: () => api.get<CatalogData>('/catalog'),
  getNetworks: () => api.get<Network[]>('/wallets/networks'),
  // Guarda la dirección de un retiro en una wallet propia, existente o nueva (#320).
  linkWalletAddress: (data: {
    walletId?: string
    newWallet?: { name: string; type: 'hardware' | 'software'; color: string; notes?: string | null }
    network_id: string | null
    address: string
  }) => api.post<{ wallet: { id: string; name: string; color: string }; addressId: string }>('/wallets/link-address', data),
  createWallet: (data: Record<string, unknown>) => api.post<{ id: string }>('/wallets', data),
  // Solo se cambian los campos enviados (#448); notes: null las vacía.
  updateWallet: (id: string, data: { name: string; type?: string; color?: string; notes?: string | null }) => api.put<{ success: boolean }>(`/wallets/${id}`, data),
  // Uso de cada wallet para Ajustes (#448): operaciones y última actividad.
  getWalletSummary: () => api.get<{ wallet_id: string; operations: number; last_activity: string | null }[]>('/wallets/summary'),
  deleteWallet: (id: string) => api.delete<void>(`/wallets/${id}`),
  createAddress: (walletId: string, data: Record<string, unknown>) => api.post<{ id: string }>(`/wallets/${walletId}/addresses`, data),
  updateAddress: (walletId: string, addressId: string, data: Record<string, unknown>) => api.put<{ success: boolean }>(`/wallets/${walletId}/addresses/${addressId}`, data),
  deleteAddress: (walletId: string, addressId: string) => api.delete<{ success: boolean }>(`/wallets/${walletId}/addresses/${addressId}`),
  syncAddress: (walletId: string, addressId: string) =>
    api.post<Array<{ asset: string; status: string; onchainBalance: number | null; expectedBalance: number; discrepancyPct: number | null }>>(
      `/wallets/${walletId}/addresses/${addressId}/sync`, {}
    ),
  getConfig: () => api.get<Record<string, string>>('/settings/config'),
  /** Zona horaria efectiva (#388, #390): zona, origen y ajuste guardado inválido. */
  getTimezone: () => api.get<TimezoneInfo>('/settings/timezone'),
  setConfig: (key: string, value: string) => api.put<{ success: boolean }>('/settings/config', { key, value }),
  getStats: () => api.get<{
    transactions: number; fifoLots: number; imports: number
    priceCache: number; wallets: number; assets: number
    /** Salud (#454): tamaño en disco y fechas ISO de lo último hecho, o null. */
    dbSizeBytes: number; lastImportAt: string | null; lastFifoAt: string | null; lastBackupAt: string | null
  }>('/settings/stats'),
  /** Si las cifras están pendientes de recálculo tras sustituir los datos (#712). */
  getRecalculo: () => api.get<EstadoRecalculo>('/fifo/estado'),
  // El backend exige { confirm: true } en estos dos borrados destructivos de
  // alcance amplio (ver routes/settings/settingsShared.ts, requireConfirm) —
  // la UI ya pide confirmación al usuario antes de llamar a estas funciones
  // (DatosSection.tsx: resetAllData tras escribir "CONFIRMAR").
  clearPriceCache: () => api.delete<{ deleted: number }>('/settings/price-cache', { confirm: true }),
  clearFailedPrices: (asset?: string) => api.delete<{ deleted: number }>(
    `/settings/price-cache/failed${asset ? `?asset=${encodeURIComponent(asset)}` : ''}`
  ),
  fixStaleWithdrawals: () => api.post<{ fixed: number; records: { id: string; asset: string; timestamp: string }[] }>('/settings/transactions/fix-stale-withdrawals', {}),
  resetAllData: () => api.delete<{ success: boolean; snapshotId: string }>('/settings/data/transactions', { confirm: true }),
  getRealizedPnl: () => api.get<{
    totalGains:  number
    totalLosses: number
    netPnl:      number
    /** Pérdidas no computables incluidas en el resultado económico (#708). */
    totalNoComputable: number
    byAsset: {
      asset:          string
      operations:     number
      realized_gains: string
      realized_losses:string
      net_pnl:        string
      no_computable:  string
      total_sold:     string
      first_sale:     string
      last_sale:      string
    }[]
  }>('/fifo/realized-pnl'),
  // year (#520): solo los movimientos de ese año natural, para las metas de «aportado».
  getEurFlow: (currency: Currency = 'EUR', year?: number) => api.get<{
    currency?: Currency
    deposited: number
    withdrawn: number
    netFromBank: number
    eurSpentBuying: number
    eurReceivedSelling: number
    netInvested: number
  }>(`/fifo/eur-flow?currency=${currency}${year === undefined ? '' : `&year=${year}`}`),
  getNotifications: () => api.get<Notification[]>('/settings/notifications'),
  // Escala del ahorro por ejercicio (#452): la oficial del año y los tipos cambiados a mano.
  getEscala: (year: number) => api.get<EscalaAhorro>(`/fiscal/escalas/${year}`),
  setEscala: (year: number, tipos: number[]) => api.put<EscalaAhorro>(`/fiscal/escalas/${year}`, { tipos }),
  resetEscala: (year: number) => api.delete<EscalaAhorro>(`/fiscal/escalas/${year}`),
  // Todos los avisos con su estado, para el resumen por categoría de Ajustes (#447).
  getAllNotifications: () => api.get<NotificationWithState[]>('/settings/notifications?incluir=todas'),
  // Descartar hasta que cambie su contenido (#447); sin ids, todos los visibles.
  dismissNotifications: (ids?: string[]) => api.post<{ dismissed: number }>('/settings/notifications/dismiss', ids ? { ids } : {}),
  // Cobertura temporal de las importaciones y revisiones de huecos (#328).
  getCobertura: () => api.get<CoberturaExchange[]>('/imports/cobertura'),
  revisarCobertura: (data: { exchange: 'binance' | 'bitvavo'; tipo: 'hueco' | 'pendiente'; desde: string; hasta: string }) =>
    api.post<{ id: string }>('/imports/cobertura/revisiones', data),
  deshacerRevisionCobertura: (id: string) => api.delete<{ ok: boolean }>(`/imports/cobertura/revisiones/${encodeURIComponent(id)}`),
  // P&L diario por día local (Europe/Madrid), #165/#166. Sin `from`: desde la primera actividad.
  getDailyPnl: (from?: string, to?: string, currency: Currency = 'EUR', incremental?: { since: string; serie: string }) => {
    const params = new URLSearchParams({ currency })
    if (from) params.set('from', from)
    if (to) params.set('to', to)
    if (incremental) { params.set('since', incremental.since); params.set('serie', incremental.serie) }
    const query = params.toString()
    return api.get<DailyPnlResponse>(`/v1/pnl/daily${query ? `?${query}` : ''}`)
  },
  // Detalle de un día del calendario de P&L (#216).
  getDayDetail: (date: string, currency: Currency = 'EUR') => api.get<DayDetailResponse>(`/v1/pnl/day?${new URLSearchParams({ date, currency })}`),
  // Detalle de varios días en una consulta (#739); los días sin actividad no vienen.
  getDaysDetail: (dates: readonly string[], currency: Currency = 'EUR') =>
    api.get<{ currency: Currency; days: DayDetailResponse[] }>(`/v1/pnl/days?${new URLSearchParams({ dates: dates.join(','), currency })}`),
  // Evolución de las últimas 24 h cada 15 min (#215).
  getIntradayPnl: (currency: Currency = 'EUR') => api.get<IntradayPnlResponse>(`/v1/pnl/intraday?${new URLSearchParams({ currency })}`),
  getPreparacionHistoricos: () => api.get<PreparacionHistoricos>('/v1/pnl/preparacion'),
  getPendingDeposits: () => api.get<Array<{
    id: string; timestamp: string; asset: string; amount: string;
    wallet_name: string; historicalPrice: number | null;
  }>>('/settings/pending-deposits'),
  // Rendimientos sin precio en la transacción (#707), con el precio de mercado sugerido si existe.
  getRendimientosSinPrecio: () => api.get<RendimientoSinPrecio[]>('/settings/rendimientos-sin-precio'),
  bulkSetCosts: (updates: { id: string; pricePerUnit: number }[]) =>
    api.post<{ success: boolean; updated: number; fifo: unknown }>('/settings/bulk-set-costs', { updates }),
  simulateSale: (asset: string, quantity: number, priceEur: number, walletId?: string, feePct?: number) =>
    api.post<SimulationResult>('/fiscal/simulate-sale', { asset, quantity, priceEur, walletId, feePct }),
  // Resultado neto por precio (#280) y cantidad para un neto en mano.
  simulateSaleCurve: (asset: string, quantity: number, prices: number[], walletId?: string, feePct?: number) =>
    api.post<{ quantity: number; points: SimulationCurvePoint[] }>('/fiscal/simulate-sale/curve', { asset, quantity, prices, walletId, feePct }),
  simulateSaleQuantity: (asset: string, priceEur: number, targetNet: number, walletId?: string, feePct?: number) =>
    api.post<{ quantity: number; netoEnMano: number; alcanzable: boolean }>('/fiscal/simulate-sale/quantity', { asset, priceEur, targetNet, walletId, feePct }),
  // Módulo fiscal detallado (pages/fiscal/Fiscal.tsx) — antes estas 8
  // llamadas usaban un fetchOk() local propio del fichero, sin pasar por
  // este cliente: sin el timeout de 30s del Nivel 2 ni el manejo de error
  // estandarizado del resto de la app.
  getFiscalYears: () => api.get<number[]>('/fiscal/years'),
  getFiscalOverview: () => api.get<YearOverview[]>('/fiscal/overview'),
  getFiscalCarryforward: () => api.get<Carryforward>('/fiscal/carryforward'),
  getFiscalSummaryDetail: (year: number) => api.get<FiscalSummary>(`/fiscal/${year}/summary`),
  /** Operaciones del ejercicio valoradas sin precio (#706). */
  getFiscalSinPrecio: (year: number) => api.get<OperacionSinPrecio[]>(`/fiscal/${year}/sin-precio`),
  /** Operaciones del ejercicio con lotes insuficientes (#709). */
  getFiscalDeficits: (year: number) => api.get<OperacionSinPrecio[]>(`/fiscal/${year}/deficits`),
  getFiscalEvents: (year: number) =>
    api.get<{ fiscalEvents: FiscalEvent[]; rendimientos: RendimientoEvent[] }>(`/fiscal/${year}/events`),
  getFiscalModelo721: (year: number) => api.get<Modelo721>(`/fiscal/${year}/modelo721`),
  // Custodia de las wallets de exchange para el 721 (#545).
  getCustodia: () => api.get<{ wallets: CustodiaWallet721[]; reglas: Regla721[] }>('/fiscal/custodia'),
  /** Lo que indica el usuario para una wallet desde una fecha (null: desde siempre); con la misma fecha, lo sustituye. */
  guardarCustodia: (walletId: string, d: { desde: string | null; enEspana: boolean; entidad: DatosEntidad721 | null }) =>
    api.put<{ ok: true }>(`/fiscal/custodia/${encodeURIComponent(walletId)}`, d),
  quitarFilaCustodia: (id: string) => api.delete<{ ok: true }>(`/fiscal/custodia/filas/${encodeURIComponent(id)}`),
  /** Vuelve a lo automático (o a «no se sabe»). */
  restablecerCustodia: (walletId: string) => api.delete<{ ok: true; quitadas: number }>(`/fiscal/custodia/${encodeURIComponent(walletId)}`),
  getFiscalBreakdown: (year: number) => api.get<BreakdownItem[]>(`/fiscal/${year}/breakdown`),
  getFiscalMonthly: (year: number) => api.get<MonthlyData>(`/fiscal/${year}/monthly`),
  /** Ejercicios declarados (#311): Renta y Modelo 721 presentados, con los cambios de la Renta. */
  getDeclaraciones: () => api.get<Declaracion[]>('/fiscal/declaraciones'),
  marcarRenta: (year: number) => api.put<Declaracion>(`/fiscal/${year}/declaracion/renta`, {}),
  marcar721: (year: number, valor?: number) => api.put<Declaracion>(`/fiscal/${year}/declaracion/modelo721`, valor === undefined ? {} : { valor }),
  marcarRevision: (year: number) => api.put<Declaracion>(`/fiscal/${year}/declaracion/revision`, {}),
  /** Quita la marca y devuelve la que había, para Deshacer (#542). */
  quitarDeclaracion: (year: number, tipo: Declaracion['tipo']) => api.delete<{ ok: true; previa: Declaracion }>(`/fiscal/${year}/declaracion/${tipo}`),
  /** Deshacer (#542): vuelve a dejar la marca tal como estaba, con su fecha y sus cifras. */
  restaurarDeclaracion: (d: Pick<Declaracion, 'ejercicio' | 'tipo' | 'declaradoEn' | 'cifras'>) =>
    api.put<Declaracion>(`/fiscal/${d.ejercicio}/declaracion/${d.tipo}/restaurar`, { declaradoEn: d.declaradoEn, cifras: d.cifras }),
  /** Calendario fiscal (#309): hitos del ciclo y el próximo, en hora de Madrid. */
  getFiscalCalendar: () => api.get<FiscalCalendar>('/fiscal/calendario'),
  /** Planificador de fin de año (#307): contexto del ejercicio en curso y lotes abiertos en orden FIFO. */
  getFiscalPlanner: () => api.get<FiscalPlanner>('/fiscal/planificador'),
  /** Cuota del ejercicio en curso con cada ganancia (o pérdida) adicional (máx. 200). */
  getPlan: (ejercicio?: number) => api.get<PlanGuardado>(`/fiscal/plan${ejercicio ? `?ejercicio=${ejercicio}` : ''}`),
  guardarPlan: (ventas: Omit<VentaPlanGuardada, 'walletNombre'>[]) => api.put<{ ok: true }>('/fiscal/plan', { ventas }),
  vaciarPlan: (ejercicio?: number) => api.delete<{ ok: true; quitadas: number }>(`/fiscal/plan${ejercicio ? `?ejercicio=${ejercicio}` : ''}`),
  simularPlan: (ventas: VentaPlanSimular[], comisionPct: number) => api.post<EfectoPlan>('/fiscal/plan/simular', { ventas, comisionPct }),
  getFiscalCuotas: (ganancias: number[]) => api.post<{ cuotaBase: number; cuotas: number[] }>('/fiscal/planificador/cuotas', { ganancias }),
  /** Neto del ejercicio hasta un día de Madrid (MM-DD), para comparar periodos (#297). */
  getFiscalNetoHasta: (year: number, hasta: string) =>
    api.get<{ year: number; hasta: string; neto: number; ganancias: number; perdidas: number; operaciones: number }>(`/fiscal/${year}/neto-hasta?hasta=${encodeURIComponent(hasta)}`),
}