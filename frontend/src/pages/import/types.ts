import type { CambioEncaje, CoberturaExchange } from '../../api/portfolio'
import type { WizardResult } from '../../components/OperationWizard'

export interface ValidationResult {
  valid: boolean
  errors: string[]
  warnings: string[]
  info: string[]           // mensajes informativos (sin acción requerida)
  detectedLanguage: string
  unknownOperations: string[]
  rowCount: number
  dateRange: { from: string; to: string } | null
}

export interface PreviewTransaction {
  operationType: string
  timestamp: string
  asset: string
  amount: number
  amountNet: number
  costAsset?: string
  costAmount?: number
  pricePerUnit?: number
  feeAsset?: string
  feeAmount?: number
  account: string
  notes?: string
  subTradeCount: number
  rawRowHashes?: string[]
  /** Fila nueva (no estaba importada); la marca el backend (#316). */
  isNew?: boolean
  /** Destino on-chain de un retiro, si el CSV lo trae (#320). */
  destino?: DestinoRetiro  /** Índice del archivo del lote del que viene (#326). */
  archivo?: number
}

export type EstadoArchivo = 'listo' | 'no_reconocido' | 'sin_novedades'

export interface ArchivoLote {
  indice: number
  nombre: string
  exchange: 'binance' | 'bitvavo'
  reconocido: boolean
  estado: EstadoArchivo
  motivo: string | null
  nuevas: number
  duplicadas: number
  repetidasEnLote: number
  rango: { from: string; to: string } | null
  /** Filas ya importadas sin su fila original que el archivo puede completar (#374). */
  faltanOriginales?: number
}

export interface DestinoRetiro {
  address: string | null
  networkId: string | null
  network: string | null
  txHash: string | null
  /** Comisión de red del historial de retiradas de Binance (#335); llega a destino el importe sin ella. */
  fee?: number | null
}

export interface UnknownOperationSample {
  timestamp: string
  asset: string
  amount: number
  originalLabel: string
  /** Filas del archivo con este tipo (#829). */
  filas: number
}

export interface DepositReview {
  txKey: string
  timestamp: string
  asset: string
  amount: number
  historicalPrice: number | null
  existingInDb?: boolean
  /** «compra»: compra con fiat cuyo pago en EUR no está en el CSV (#435). */
  kind?: 'deposito' | 'compra'
}

/** Depósito que es la llegada de un traspaso entre wallets propias: no necesita coste (#693). */
export interface LlegadaTraspaso {
  txKey: string
  timestamp: string
  asset: string
  amount: number
  origen: string | null
}

/** Fila del archivo que no se importa (#710). */
export interface FilaExcluida {
  fila: number
  tipo: string
  motivo: 'tipo_desconocido' | 'fecha_invalida' | 'importe_invalido' | 'sin_importe_cobrado'
  fecha: string
  activo: string
  importe: number | null
  /** Nombre del archivo, solo en un lote. */
  archivo?: string
}

export interface PreviewResult {
  validation: ValidationResult
  transactions: PreviewTransaction[]
  duplicateCount: number
  newCount: number
  errors: string[]
  excluidas?: FilaExcluida[]
  unknownOperationSamples: Record<string, UnknownOperationSample>
  depositReviews: DepositReview[]
  /** Depósitos que llegan de un traspaso ya registrado: sin coste que revisar (#693). */
  llegadasTraspaso?: LlegadaTraspaso[]
  /** Exchange con el que se ha leído el archivo (detectado o elegido) (#318). */
  exchange?: 'binance' | 'bitvavo'
  deteccion?: { exchange: 'binance' | 'bitvavo' | null; idioma: string; reconocido: boolean; esperadas: Record<'binance' | 'bitvavo', string> }
  /** Historial de retiradas de Binance aportado (#320). */
  retiradas?: { filas: number; emparejadas: number; retiros: number } | null  /** Retiros ya importados sin dirección que estos archivos pueden completar (#330). */
  existentes?: RetiroExistente[]
  /** Encaje del lote en la cobertura de cada exchange (#328). */
  encaje?: { cobertura: CoberturaExchange[]; cambios: CambioEncaje[] }
  /** Archivos del lote y filas repetidas entre ellos (#326). */
  archivos?: ArchivoLote[]
  repetidasEnLote?: number
  /** Filas ya importadas sin su fila original que estos archivos pueden completar (#374). */
  originalRowsMissing?: number
}

export interface ProgressEvent {
  phase: 'importing' | 'prices' | 'fifo' | 'done' | 'error'
  message: string
  progress?: number
  total?: number
  /** Segundos de espera por rate limit de CoinGecko (#324). */
  espera?: number
  /** Avance sin interés para el log técnico (#324). */
  soloProgreso?: boolean
  /** Resumen estructurado del evento final (#324). */
  resumen?: ResumenImportacion
  /** Error con las operaciones ya importadas y el FIFO sin recalcular (#703): no hay que reintentar. */
  fifoFallido?: boolean
  /** Instante de recepción en el cliente (ms), para la cuenta atrás. */
  t?: number
}

export interface ResumenImportacion {
  importId: string
  /** Desglose del lote (#326): una importación por archivo. */
  archivos?: { importId: string; archivo: string; exchange: string; nuevas: number; duplicadas: number; editadas_respetadas?: number; originales_completadas?: number }[]
  archivo: string
  nuevas: number
  duplicadas: number
  precios: { necesarios: number; obtenidos: number; sinPrecio: { activo: string; fecha: string }[] }
  avisos: { tipo: 'sin_compras' | 'transferencia' | 'lote_sintetico' | 'comision_mayor' | 'sin_precio' | 'otro'; activo: string | null; veces: number; mensaje: string }[]
  /** Filas de un tipo catalogado en el asistente que no se importan, para registrarlas a mano (#829). */
  catalogadasSinImportar?: { etiqueta: string; motivo: string; filas: number; mensaje: string; ejemplos: { fecha: string; activo: string; importe: number }[] }[]
  impacto: { year: number; antes: number; despues: number }[]
}

export const LANG_LABELS: Record<string, string> = {
  en: 'Inglés',
  es: 'Español',
  unknown: 'Desconocido',
}

export const ACCOUNT_COLORS: Record<string, string> = {
  'Spot':             '#6366f1',
  'Funding':          '#8b5cf6',
  'Cross Margin':     '#f59e0b',
  'Isolated Margin':  '#e74c3c',
  'Futures':          '#e74c3c',
  'Bitvavo':          '#273A75',
}

export { type WizardResult }

// Cobertura temporal por exchange (#328): tipos de la API.
export type { TramoCobertura, HuecoCobertura, CoberturaExchange, CuentaCobertura, CoberturaRetiradas, TipoEncaje, CambioEncaje } from '../../api/portfolio'

/** Retiro ya importado que se puede completar con dirección y reasignar (#330). */
export interface RetiroExistente {
  id: string
  exchange: 'binance' | 'bitvavo'
  timestamp: string
  asset: string
  amount: number
  account: string
  /** Wallet propia (id), '__external__', '__gift__', '__lost__' o '' si está pendiente. */
  destinoActual: string
  destino: DestinoRetiro
}

export interface ResultadoExistentes { direcciones: number; destinos: number; comisiones: number; fifo: boolean }
