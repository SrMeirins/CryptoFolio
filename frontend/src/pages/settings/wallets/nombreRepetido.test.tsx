import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ApiError } from '../../../api/client'
import { explicarFallo } from '../../../utils/explicarFallo'
import { accionAviso, NOTIFICATION_CATEGORIES, rutaAviso } from '../../../constants/notifications'
import { AddWalletForm } from './AddWalletForm'

// Nombres de wallet sin distinguir mayúsculas (#722). Datos sintéticos.
const MENSAJE = 'Ya existe la wallet «AUD Ledger»: elige otro nombre (no se distinguen mayúsculas y minúsculas)'

describe('wallets con el mismo nombre en distinta caja (#722)', () => {
  it('el 409 del alta o la edición se muestra tal cual, como frase', () => {
    expect(explicarFallo(new ApiError(409, MENSAJE, { error: MENSAJE }))).toBe(`${MENSAJE}.`)
  })

  it('el formulario de alta enlaza el nombre con su etiqueta y no marca error de entrada', () => {
    const html = renderToStaticMarkup(<AddWalletForm onSave={async () => {}} onCancel={() => {}} />)
    expect(html).toMatch(/<label for="([^"]+)-nombre"/)
    expect(html).toContain('aria-invalid="false"')
    expect(html).not.toContain('role="alert"')
  })

  it('el aviso de wallets renombradas lleva a Ajustes, sección Wallets, y se silencia con «Wallets»', () => {
    expect(rutaAviso('wallets-renombradas')).toBe('/settings?tab=wallets')
    expect(accionAviso('wallets-renombradas')).toBe('Ir a Wallets')
    expect(NOTIFICATION_CATEGORIES.find(c => c.key === 'wallets')?.hint).toContain('wallets renombradas')
  })
})
