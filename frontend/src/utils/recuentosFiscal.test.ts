import { describe, expect, it } from 'vitest'
import { recuentosEjercicio } from './recuentosFiscal'

describe('recuentosEjercicio (#718)', () => {
  it('rotula aparte operaciones, lotes consumidos y cobros de rendimientos, sin sumarlos', () => {
    expect(recuentosEjercicio({ numOperacionesPatrimoniales: 36, numLotesConsumidos: 99, numRendimientos: 11 })).toEqual([
      { key: 'ops', label: 'Operaciones', value: 36 },
      { key: 'lotes', label: 'Lotes consumidos', value: 99 },
      { key: 'cobros', label: 'Cobros de rendimientos', value: 11 },
    ])
  })

  it('sin cobros no muestra la cifra de rendimientos', () => {
    expect(recuentosEjercicio({ numOperacionesPatrimoniales: 2, numLotesConsumidos: 3, numRendimientos: 0 }).map(r => r.key)).toEqual(['ops', 'lotes'])
  })
})
