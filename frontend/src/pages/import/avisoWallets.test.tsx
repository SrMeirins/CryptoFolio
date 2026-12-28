import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { avisoWallets } from './avisoWallets'
import { AvisoWallets } from './AvisoWallets'

const base = { walletsCargadas: true, walletsPropias: 0, importaciones: 0, descartado: false }

describe('avisoWallets (#727)', () => {
  it('cartera vacía: consejo inicial', () => {
    expect(avisoWallets(base)).toBe('inicial')
  })
  it('con importaciones previas: variante sin «antes de importar»', () => {
    expect(avisoWallets({ ...base, importaciones: 2 })).toBe('conImportaciones')
  })
  it('con wallets propias configuradas no aparece', () => {
    expect(avisoWallets({ ...base, walletsPropias: 1 })).toBeNull()
    expect(avisoWallets({ ...base, walletsPropias: 1, importaciones: 3 })).toBeNull()
  })
  it('no aparece sin saber el estado de las wallets ni tras descartarlo', () => {
    expect(avisoWallets({ ...base, walletsCargadas: false })).toBeNull()
    expect(avisoWallets({ ...base, descartado: true })).toBeNull()
  })
})

describe('AvisoWallets (#727)', () => {
  const pinta = (v: 'inicial' | 'conImportaciones') =>
    renderToStaticMarkup(<MemoryRouter><AvisoWallets variante={v} onDismiss={() => {}} /></MemoryRouter>)

  it('el inicial enlaza a Wallets', () => {
    const html = pinta('inicial')
    expect(html).toContain('Configura tus wallets antes de importar')
    expect(html).toContain('href="/settings?tab=wallets"')
  })
  it('con importaciones no dice «antes de importar»', () => {
    const html = pinta('conImportaciones')
    expect(html).not.toContain('antes de importar')
    expect(html).toContain('Hay retiros sin destino')
  })
})
