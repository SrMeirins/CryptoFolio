import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { avisoWallets } from './avisoWalletsEstado'
import { AvisoWallets } from './AvisoWallets'

const base = { walletsPropias: 0, importaciones: 0, retirosPendientes: 0, descartado: false }

describe('avisoWallets (#727)', () => {
  it('cartera vacía: consejo inicial', () => {
    expect(avisoWallets(base)).toBe('inicial')
  })
  it('con importaciones y retiros sin destino: variante de retiros', () => {
    expect(avisoWallets({ ...base, importaciones: 2, retirosPendientes: 3 })).toBe('retiros')
  })
  it('con importaciones y ningún retiro pendiente no sale nada (tampoco tras importar)', () => {
    expect(avisoWallets({ ...base, importaciones: 2, retirosPendientes: 0 })).toBeNull()
  })
  it('con importaciones y sin saber los retiros no afirma nada', () => {
    expect(avisoWallets({ ...base, importaciones: 2, retirosPendientes: null })).toBeNull()
  })
  it('con wallets propias configuradas no aparece', () => {
    expect(avisoWallets({ ...base, walletsPropias: 1 })).toBeNull()
    expect(avisoWallets({ ...base, walletsPropias: 1, importaciones: 3, retirosPendientes: 2 })).toBeNull()
  })
  it('no aparece sin saber las wallets o las importaciones ni tras descartarlo', () => {
    expect(avisoWallets({ ...base, walletsPropias: null })).toBeNull()
    expect(avisoWallets({ ...base, importaciones: null })).toBeNull()
    expect(avisoWallets({ ...base, descartado: true })).toBeNull()
  })
})

describe('AvisoWallets (#727)', () => {
  const pinta = (v: 'inicial' | 'retiros') =>
    renderToStaticMarkup(<MemoryRouter><AvisoWallets variante={v} onDismiss={() => {}} /></MemoryRouter>)

  it('el inicial enlaza a Wallets', () => {
    const html = pinta('inicial')
    expect(html).toContain('Configura tus wallets antes de importar')
    expect(html).toContain('href="/settings?tab=wallets"')
  })
  it('la de retiros no dice «antes de importar»', () => {
    const html = pinta('retiros')
    expect(html).not.toContain('antes de importar')
    expect(html).toContain('Hay retiros sin destino')
  })
})
