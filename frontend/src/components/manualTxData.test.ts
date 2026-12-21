import { describe, expect, it } from 'vitest'
import { amountNetFor, buildTxData, camposDelTipo, precioDesfasado, textoPerdida, editFormType, savedOperationType } from './manualTxData'
import type { Transaction } from '../api/portfolio'

// Neto al editar (#378): editar sin cambiar la cantidad no altera el neto de
// una importada con la comisión descontada (antes se igualaba a la cantidad).
describe('amountNetFor (#378)', () => {
  const importada = { amount: '526.3', amount_net: '525.8' }

  it('misma cantidad (aunque llegue como número): conserva el neto guardado', () => {
    expect(amountNetFor('526.3', importada)).toBe('525.8')
    expect(amountNetFor(526.3, importada)).toBe('525.8')
  })

  it('cantidad cambiada: el neto es la cantidad, como al crear', () => {
    expect(amountNetFor(500, importada)).toBe(500)
  })

  it('sin original (alta) o sin cantidad', () => {
    expect(amountNetFor(10)).toBe(10)
    expect(amountNetFor(null, importada)).toBeNull()
    expect(amountNetFor('', importada)).toBeNull()
  })
})

// Editar importadas sin formulario propio (#394): BUY y SELL usan el
// equivalente del catálogo y al guardar conservan su tipo.
describe('editFormType y savedOperationType (#394)', () => {
  const tx = (operation_type: string, cost_asset: string | null) => ({ operation_type, cost_asset })

  it('BUY y SELL con EUR o sin contrapartida: formulario de EUR', () => {
    expect(editFormType(tx('BUY', 'EUR'))).toBe('BUY_FIAT')
    expect(editFormType(tx('BUY', 'eur'))).toBe('BUY_FIAT')
    expect(editFormType(tx('BUY', null))).toBe('BUY_FIAT')
    expect(editFormType(tx('SELL', 'EUR'))).toBe('SELL_FIAT')
  })

  it('con otra contrapartida (también otra divisa): formulario de cripto', () => {
    expect(editFormType(tx('BUY', 'USDT'))).toBe('BUY_CRYPTO')
    expect(editFormType(tx('BUY', 'USD'))).toBe('BUY_CRYPTO')
    expect(editFormType(tx('SELL', 'USDC'))).toBe('SELL_CRYPTO')
  })

  it('el resto de tipos se editan con su propio formulario', () => {
    expect(editFormType(tx('BUY_CRYPTO', 'USDT'))).toBe('BUY_CRYPTO')
    expect(editFormType(tx('MARGIN_BORROW', null))).toBe('MARGIN_BORROW')
  })

  it('con el formulario equivalente se guarda el tipo original', () => {
    expect(savedOperationType('BUY_CRYPTO', tx('BUY', 'USDT'))).toBe('BUY')
    expect(savedOperationType('SELL_FIAT', tx('SELL', 'EUR'))).toBe('SELL')
  })

  it('si se elige otro tipo, o al crear, se guarda el elegido', () => {
    expect(savedOperationType('BUY_FIAT', tx('BUY', 'USDT'))).toBe('BUY_FIAT')
    expect(savedOperationType('AIRDROP', tx('BUY', 'EUR'))).toBe('AIRDROP')
    expect(savedOperationType('BUY_FIAT')).toBe('BUY_FIAT')
  })
})

describe('hash de la transacción (#551)', () => {
  const original = { operation_type: 'AIRDROP', cost_asset: null, amount: 1, amount_net: 1, tx_hash: 'abc123' } as unknown as Transaction
  const campos = (tx_hash?: string) => ({ operationTypeId: 'AIRDROP', fields: { asset: 'ETH', amount: 1, from_wallet: 'w', timestamp: '2024-01-01T00:00:00Z', ...(tx_hash === undefined ? {} : { tx_hash }) } })
  it('al crear lo envía, y vacío envía null', () => {
    expect(buildTxData(campos('0xAB'), undefined).txHash).toBe('0xAB')
    expect(buildTxData(campos(''), undefined).txHash).toBeNull()
  })
  it('sin campo de hash no lo envía', () => {
    expect(buildTxData(campos(), undefined).txHash).toBeUndefined()
  })
  it('al editar sin tocarlo no lo envía, aunque sea atípico; si cambia, sí; si se vacía, lo borra', () => {
    expect(buildTxData(campos('abc123'), original).txHash).toBeUndefined()
    expect(buildTxData(campos('nuevo'), original).txHash).toBe('nuevo')
    expect(buildTxData(campos(''), original).txHash).toBeNull()
  })
})

describe('textoPerdida (#551)', () => {
  const eur = (v: number) => `${v < 0 ? '-' : ''}${Math.abs(v)} €`
  it('un solo signo, venga la pérdida en positivo o en negativo', () => {
    expect(textoPerdida(-297, eur)).toBe('-297 €')
    expect(textoPerdida(297, eur)).toBe('-297 €')
  })
})

// Traspaso, retirada y activo del catálogo (#676, #677). Datos sintéticos.
describe('traspaso y retirada (#676)', () => {
  const base = { timestamp: '2024-03-01T10:00:00.000Z', from_wallet: 'w-a', asset: 'BTC', amount: 0.4 }

  it('el traspaso se guarda como WITHDRAW con destino y la comisión en el mismo activo, como los importadores', () => {
    const d = buildTxData({ operationTypeId: 'TRANSFER', fields: { ...base, to_wallet: 'w-b', fee_amount: 0.001 } })
    expect(d).toMatchObject({ operationType: 'WITHDRAW', asset: 'BTC', amount: 0.4, amountNet: 0.4, feeAsset: 'BTC', feeAmount: 0.001, wallet_id: 'w-a', destinationWalletId: 'w-b' })
    expect(d).not.toHaveProperty('destinoExterno')
  })

  it('la comisión va en el activo del traspaso aunque quedara otro de antes (el motor solo usa esa)', () => {
    const d = buildTxData({ operationTypeId: 'TRANSFER', fields: { ...base, asset: 'BTC', to_wallet: 'w-b', fee_asset: 'XRP', fee_amount: 0.001 } })
    expect(d).toMatchObject({ feeAsset: 'BTC', feeAmount: 0.001 })
  })

  it('sin comisión no envía activo de comisión', () => {
    const d = buildTxData({ operationTypeId: 'TRANSFER', fields: { ...base, to_wallet: 'w-b' } })
    expect(d).toMatchObject({ feeAsset: null, feeAmount: null })
  })

  it('una retirada a una wallet externa lo pide al servidor sin id', () => {
    const d = buildTxData({ operationTypeId: 'WITHDRAW', fields: { ...base, to_wallet: '__externa__' } })
    expect(d).toMatchObject({ operationType: 'WITHDRAW', destinationWalletId: null, destinoExterno: true })
  })

  it('al editar, un retiro a una wallet propia se abre como traspaso y se guarda como WITHDRAW', () => {
    const tx = { operation_type: 'WITHDRAW', cost_asset: null, destination_wallet_id: 'w-b', destination_wallet_name: 'Tangem' }
    expect(editFormType(tx)).toBe('TRANSFER')
    expect(savedOperationType('TRANSFER', tx)).toBe('WITHDRAW')
    expect(editFormType({ ...tx, destination_wallet_name: 'Wallets externas' })).toBe('WITHDRAW')
  })

  it('depósito y retirada de EUR envían EUR como activo', () => {
    expect(buildTxData({ operationTypeId: 'DEPOSIT_FIAT', fields: { timestamp: base.timestamp, from_wallet: 'w-a', amount: 1000 } })).toMatchObject({ asset: 'EUR', amount: 1000 })
  })
})

describe('camposDelTipo (#676)', () => {
  const traspaso = { fields: [{ name: 'from_wallet' }, { name: 'to_wallet' }, { name: 'asset' }, { name: 'amount' }] }
  const compra = { fields: [{ name: 'from_wallet' }, { name: 'asset' }, { name: 'amount' }, { name: 'cost_amount' }] }

  it('quita el destino y la comisión que quedaron de otro tipo elegido antes', () => {
    expect(camposDelTipo(compra, { from_wallet: 'a', to_wallet: 'b', fee_amount: 1, asset: 'BTC' })).toEqual({ from_wallet: 'a', asset: 'BTC' })
    expect(camposDelTipo(traspaso, { from_wallet: 'a', to_wallet: 'b' })).toEqual({ from_wallet: 'a', to_wallet: 'b' })
  })

  it('sin nada que quitar devuelve los mismos campos (quien los use para enviar debe copiarlos)', () => {
    const campos = { from_wallet: 'a' }
    expect(camposDelTipo(traspaso, campos)).toBe(campos)
  })

  it('al editar solo quita el destino: lo demás puede venir del importador', () => {
    expect(camposDelTipo(compra, { to_wallet: 'b', price_eur: 3, fee_amount: 1 }, true)).toEqual({ price_eur: 3, fee_amount: 1 })
  })
})

describe('activo del catálogo (#677)', () => {
  const fields = { timestamp: '2024-05-01T10:00:00.000Z', from_wallet: 'w-a', asset: 'MNV', amount: 100, activo_catalogo: { id: 'moneda-nueva', symbol: 'MNV', name: 'Moneda Nueva' } }

  it('se envía con su id y nombre mientras sea el activo elegido', () => {
    expect(buildTxData({ operationTypeId: 'BUY_FIAT', fields })).toMatchObject({ activoCatalogo: { id: 'moneda-nueva', name: 'Moneda Nueva' } })
  })

  it('si luego se elige otro activo, no se envía', () => {
    expect(buildTxData({ operationTypeId: 'BUY_FIAT', fields: { ...fields, asset: 'BTC' } })).not.toHaveProperty('activoCatalogo')
  })
})

// Al editar, las cantidades de la API llegan con 18 decimales: el campo muestra el número (#551).
describe('txToInitialValues: cantidades como número (#551)', () => {
  it('«123.000000000000000000» se carga como 123', async () => {
    const { txToInitialValues } = await import('./manualTxData')
    const tx = { operation_type: 'DEPOSIT_FIAT', timestamp: '2026-01-01T00:00:00Z', asset: 'EUR', amount: '123.000000000000000000', cost_asset: null, cost_amount: null,
      price_per_unit: null, fee_asset: null, fee_amount: '0.500000000000000000', wallet_id: 'w', destination_wallet_id: null, notes: null, tx_hash: null } as unknown as Parameters<typeof txToInitialValues>[0]
    const f = txToInitialValues(tx).fields
    expect(f.amount).toBe(123)
    expect(f.fee_amount).toBe(0.5)
    expect(f.cost_amount).toBeUndefined()
  })
})

describe('precio de un rendimiento (#707)', () => {
  it('un precio vacío se envía como null, no como 0; un 0 escrito se envía como 0', () => {
    const base = { timestamp: '2024-04-01T10:00:00Z', asset: 'BBB', amount: 1, from_wallet: 'w' }
    expect(buildTxData({ operationTypeId: 'AIRDROP', fields: { ...base, price_eur: '' } }).pricePerUnit).toBeNull()
    expect(buildTxData({ operationTypeId: 'AIRDROP', fields: { ...base, price_eur: 0 } }).pricePerUnit).toBe(0)
  })

  const original = { operation_type: 'STAKING_REWARD', timestamp: '2024-04-01T10:00:00Z', asset: 'BBB', price_per_unit: '12.5' }

  it('avisa si cambia el día o el activo y el precio sigue siendo el guardado (decisión B)', () => {
    expect(precioDesfasado(original, { timestamp: '2024-04-02T10:00:00Z', asset: 'BBB', price_eur: 12.5 })).toEqual({ fecha: true, activo: false })
    expect(precioDesfasado(original, { timestamp: '2024-04-01T10:00:00Z', asset: 'ccc', price_eur: 12.5 })).toEqual({ fecha: false, activo: true })
    expect(precioDesfasado(original, { timestamp: '2024-05-01T10:00:00Z', asset: 'CCC', price_eur: 12.5 })).toEqual({ fecha: true, activo: true })
  })

  it('no avisa si solo cambia la hora del mismo día, si el precio ya se cambió o si no es un rendimiento', () => {
    expect(precioDesfasado(original, { timestamp: '2024-04-01T18:00:00Z', asset: 'BBB', price_eur: 12.5 })).toBeNull()
    expect(precioDesfasado(original, { timestamp: '2024-04-02T10:00:00Z', asset: 'BBB', price_eur: 13 })).toBeNull()
    expect(precioDesfasado({ ...original, operation_type: 'BUY' }, { timestamp: '2024-04-02T10:00:00Z', price_eur: 12.5 })).toBeNull()
    expect(precioDesfasado({ ...original, price_per_unit: null }, { timestamp: '2024-04-02T10:00:00Z', price_eur: '' })).toBeNull()
    expect(precioDesfasado(undefined, { timestamp: '2024-04-02T10:00:00Z', price_eur: 12.5 })).toBeNull()
  })
})

// «Pérdida justificada» (#708): se marca al dar de alta la pérdida y se conserva al editarla.
describe('buildTxData: pérdida justificada (#708)', () => {
  const alta = (operationTypeId: string, extra: Record<string, unknown>) =>
    buildTxData({ operationTypeId, fields: { asset: 'AAA', amount: 1, from_wallet: 'w', timestamp: '2026-01-01T00:00:00Z', ...extra } })
  it('viaja en una pérdida, con su valor', () => {
    expect(alta('LOST', { perdida_justificada: true }).perdidaJustificada).toBe(true)
    expect(alta('LOST', { perdida_justificada: false }).perdidaJustificada).toBe(false)
  })
  it('sin tocarla, o en otro tipo, no se envía', () => {
    expect(alta('LOST', {})).not.toHaveProperty('perdidaJustificada')
    expect(alta('GIFT_SENT', { perdida_justificada: true })).not.toHaveProperty('perdidaJustificada')
  })
})
