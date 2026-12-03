import type { OperationType } from './types';

export const FEE_OPERATIONS: OperationType[] = [
  {
    id: 'FEE_NETWORK',
    category: 'FEE',
    label: 'Comisión de red',
    description: 'Comisión de red (gas) pagada en una transacción on-chain',
    helper: 'Comisión de red independiente no asociada a una compraventa concreta.',
    fiscalHelper: 'Hacienda España: gasto deducible.',
    fiscalTreatment: 'DEDUCTIBLE_EXPENSE',
    fifoEffect: 'REDUCE_LOT',
    badge: 'Gasto Deducible',
    badgeColor: 'blue',
    example: 'Pagas 0.001 ETH de gas para interactuar con un contrato',
    fields: [
      { name: 'timestamp',   label: 'Fecha y hora',        required: true,  type: 'datetime' },
      { name: 'fee_asset',   label: 'Activo de la comisión',    required: true,  type: 'asset' },
      { name: 'fee_amount',  label: 'Cantidad de la comisión',     required: true,  type: 'number' },
      { name: 'from_wallet', label: 'Wallet',              required: true,  type: 'wallet' },
      { name: 'tx_hash',     label: 'Hash de transacción', required: false, type: 'text' },
      { name: 'notes',       label: 'Descripción',         required: false, type: 'text' },
    ],
  },

  {
    id: 'FEE_EXCHANGE',
    category: 'FEE',
    label: 'Comisión de exchange',
    description: 'Comisión cobrada por el exchange no asociada a una operación',
    helper: 'Comisiones standalone del exchange como custodia mensual.',
    fiscalHelper: 'Hacienda España: gasto deducible vinculado a actividad de inversión.',
    fiscalTreatment: 'DEDUCTIBLE_EXPENSE',
    fifoEffect: 'REDUCE_LOT',
    badge: 'Gasto Deducible',
    badgeColor: 'blue',
    example: 'Binance cobra 5 USDC de comisión de custodia mensual',
    fields: [
      { name: 'timestamp',   label: 'Fecha y hora',     required: true,  type: 'datetime' },
      { name: 'fee_asset',   label: 'Activo de la comisión', required: true,  type: 'asset' },
      { name: 'fee_amount',  label: 'Cantidad de la comisión',  required: true,  type: 'number' },
      { name: 'from_wallet', label: 'Wallet',           required: true,  type: 'wallet' },
      { name: 'exchange',    label: 'Exchange',         required: false, type: 'text' },
      { name: 'notes',       label: 'Descripción',      required: false, type: 'text' },
    ],
  },
];
