import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { CatalogData, OperationType } from '../../api/portfolio'
import { TypeStep } from './TypeStep'

// Etiquetas fiscales de las rentas en especie (#719), igual que Fiscal. Datos sintéticos.
const tipo = (id: string, badge: string, fiscalTreatment: string): OperationType => ({
  id, category: 'INCOME', label: id, description: 'Descripción', helper: '', fiscalHelper: '', fiscalTreatment,
  fifoEffect: 'OPEN_LOT', fields: [], badge, badgeColor: 'amber',
} as OperationType)
const catalog = {
  operations: [
    tipo('AIRDROP', 'Base general', 'GENERAL_INCOME'),
    tipo('MINING_REWARD', 'Base general', 'GENERAL_INCOME'),
    tipo('CASHBACK', 'Base general', 'GENERAL_INCOME'),
    tipo('STAKING_REWARD', 'Rendimiento Cap. Mob.', 'CAPITAL_INCOME'),
  ],
  categories: [],
} as unknown as CatalogData

describe('TypeStep: efecto fiscal de las rentas en especie', () => {
  const html = renderToStaticMarkup(<TypeStep catalog={catalog} onSelect={() => {}} />)
  it('airdrop, minería y cashback figuran en la base general', () => {
    expect(html.match(/Base general: ganancia no derivada de transmisión/g)).toHaveLength(3)
  })
  it('el staking sigue como rendimiento del capital mobiliario y nada habla de actividad económica', () => {
    expect(html).toContain('Rendimiento del capital mobiliario')
    expect(html).not.toContain('Actividad económica')
  })
})
