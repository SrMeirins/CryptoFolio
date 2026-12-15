// Tipos para el parser CSV de Binance

export interface RawCsvRow {
  userId: string;
  time: Date;
  account: 'Spot' | 'Funding' | string;
  operation: string;
  coin: string;
  change: number;
  remark: string;
  rowHash: string;
}

// Fila cruda (columnas originales del CSV) emparejada con el hash que el
// propio parser calculó UNA sola vez. Antes, importer.ts volvía a parsear
// el CSV y recalculaba occurrenceIndex/rowHash por su cuenta para resolver
// destinos de transferencia interna — dos fórmulas de hash para la misma
// fila que, si se desincronizan, fallan en silencio (incidente real,
// 2026-09-29). Exponer esto aquí hace que haya una única fuente de verdad.
export interface RawRowWithHash {
  record: Record<string, string>;
  hash: string;
}

// CONVERT_IN/CONVERT_OUT/INTERNAL_TRANSFER NO están aquí a propósito: eran
// valores muertos que ningún parser llegó a producir nunca, y el enum
// operation_type de la BD ya no los tiene (eliminados en el squash de
// schema.sql, Nivel 2) — mantenerlos en este tipo permitiría construir una
// ParsedTransaction que pase el type-check pero cuyo INSERT fallaría en BD.
export type OperationType =
  | 'BUY'
  | 'SELL'
  | 'DEPOSIT_FIAT'
  | 'DEPOSIT_CRYPTO'
  | 'WITHDRAW_FIAT'
  | 'WITHDRAW'
  | 'FEE_EXCHANGE'
  | 'FEE'
  | 'TRANSFER_INTERNAL'
  | 'STAKING_LOCK'
  | 'STAKING_UNLOCK'
  | 'LAUNCHPOOL_LOCK'
  | 'LAUNCHPOOL_UNLOCK'
  | 'STAKING_REWARD'
  | 'MINING_REWARD'
  | 'LENDING_INTEREST'
  | 'LENDING_INTEREST_LOCKED'
  | 'CASHBACK'
  | 'AIRDROP'
  | 'FORK'
  | 'GIFT_SENT'
  | 'LOST'
  | 'MARGIN_BORROW'
  | 'MARGIN_REPAY'
  | 'IGNORED';

export interface ParsedTransaction {
  operationType: OperationType;
  timestamp: Date;
  // Activo principal recibido o gastado
  asset: string;
  amount: number;        // Bruto
  amountNet: number;     // Neto (descontando fees en mismo activo)
  // Contrapartida (con qué se pagó)
  costAsset?: string;
  costAmount?: number;   // Siempre positivo
  // Precio unitario
  pricePerUnit?: number; // costAmount / amount en costAsset
  // Fees
  feeAsset?: string;
  feeAmount?: number;    // Siempre positivo
  /** Comisión que el exchange ya incluye en costAmount (#415): solo informativa. */
  includedFeeAsset?: string;
  includedFeeAmount?: number;
  // Meta
  account: string;
  notes?: string;
  subTradeCount: number;
  rawRowHashes: string[];
  needsCostReview?: boolean;  // depósito externo: coste de adquisición desconocido
  /** Compra con fiat cuya fila de pago no está en el CSV (#435): coste a revisar, nunca rendimiento. */
  orphanFiatBuy?: boolean;
  /**
   * Comisión de una orden en una segunda moneda (#543): primer hash de la
   * compra o venta a la que pertenece. El importador la enlaza (linked_tx_id)
   * y el FIFO la cuenta como gasto de esa operación.
   */
  comisionDe?: string;
}

/**
 * Fila que el parser no puede importar sin inventar datos (#710): se lista en la
 * revisión y el resto del archivo se importa igual.
 */
export interface FilaExcluida {
  /** Línea del archivo (la cabecera es la 1). */
  fila: number;
  tipo: string;
  motivo: 'tipo_desconocido' | 'fecha_invalida' | 'importe_invalido' | 'sin_importe_cobrado';
  /** Fecha y hora tal como vienen en el archivo (hora local). */
  fecha: string;
  activo: string;
  importe: number | null;
}

// Lo que devuelve el parser completo
export interface CsvParseResult {
  transactions: ParsedTransaction[];
  ignoredRows: RawCsvRow[];
  errors: ParseError[];
  /** Filas excluidas una a una (#710); hoy solo las da Bitvavo. */
  excluidas?: FilaExcluida[];
  /** Filas de Bitvavo con un tipo desconocido que el asistente puede catalogar (#829). */
  desconocidas?: FilaDesconocida[];
  // Filas crudas + hash, en el mismo orden de lectura del CSV. Permite a
  // importer.ts resolver metadatos que necesitan el CSV original (ej. qué
  // cuenta recibió una transferencia interna) sin volver a parsear el
  // archivo ni recalcular el hash por su cuenta.
  rawRows: RawRowWithHash[];
  stats: {
    totalRows: number;
    parsedRows: number;
    ignoredRows: number;
    errorRows: number;
    transactionCount: number;
  };
}

export interface ParseError {
  rows: RawCsvRow[];
  message: string;
  /** Línea del archivo de la fila excluida (Bitvavo, #710). */
  fila?: number;
}

/**
 * Fila de un tipo que el parser no conoce y que el usuario puede catalogar en el
 * asistente de la revisión (#829): lo mínimo para importarla con el tipo elegido.
 */
export interface FilaDesconocida {
  /** Tipo tal como viene en el archivo: es la clave del asistente. */
  etiqueta: string;
  hash: string;
  timestamp: Date;
  activo: string;
  /** Valor absoluto de la cantidad del archivo. */
  importe: number;
  cuenta: string;
  /** Línea del archivo (Bitvavo): quita su aviso de exclusión al catalogarla. */
  fila?: number;
}
