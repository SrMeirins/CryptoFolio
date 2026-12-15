import { describe, expect, it } from 'vitest'
import { resueltasParaEnviar } from './resueltas'

// Lo catalogado en el asistente se envía como datos de una operación manual (#829). Datos sintéticos.
describe('resueltasParaEnviar', () => {
  it('envía una operación catalogada con los datos de una operación manual', () => {
    const r = resueltasParaEnviar({
      'Rare Reward': { operationTypeId: 'AIRDROP', applyToAll: true, fields: { asset: 'ABC', amount: 2, timestamp: '2024-03-01T10:00:00.000Z', from_wallet: 'w1', price_eur: 1.5 } },
    })
    expect(r['Rare Reward'].applyToAll).toBe(true)
    expect(r['Rare Reward'].data).toMatchObject({ operationType: 'AIRDROP', asset: 'ABC', amount: 2, wallet_id: 'w1', pricePerUnit: 1.5 })
  })

  it('un tipo ignorado se envía solo como IGNORED', () => {
    const r = resueltasParaEnviar({ 'Otra': { operationTypeId: 'IGNORED', fields: {} } })
    expect(r['Otra']).toEqual({ applyToAll: true, data: { operationType: 'IGNORED' } })
  })

  it('no envía los tipos sin elegir', () => {
    expect(resueltasParaEnviar({ 'Sin elegir': { operationTypeId: '', fields: {} } })).toEqual({})
  })
})
