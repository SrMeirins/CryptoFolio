import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { DeleteWalletButton } from './DeleteWalletButton'
import { motivoNoBorrable } from './helpers'

const render = (operations: number) => renderToStaticMarkup(
  <DeleteWalletButton name="Fría sintética" operations={operations} onDelete={() => {}} onBlocked={() => {}} />,
)

describe('DeleteWalletButton (#711)', () => {
  it('sin operaciones está activo', () => {
    expect(render(0)).not.toContain('aria-disabled="true"')
  })

  it('con operaciones queda desactivado pero enfocable', () => {
    const html = render(2)
    expect(html).toContain('aria-disabled="true"')
    expect(html).not.toContain('disabled=""')
  })

  it('el motivo lleva el recuento, en singular y en plural', () => {
    expect(motivoNoBorrable(1)).toBe('Tiene 1 operación: reasígnala o bórrala antes')
    expect(motivoNoBorrable(1234)).toBe('Tiene 1.234 operaciones: reasígnalas o bórralas antes')
  })
})
