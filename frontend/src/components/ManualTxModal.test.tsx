import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ConfirmarDescarte } from './ManualTxModal'

// La confirmación de descarte nombra el botón igual que su título (#746): al crear, «la operación»;
// al editar, «los cambios».
describe('ConfirmarDescarte', () => {
  const pintar = (editando: boolean) => renderToStaticMarkup(<ConfirmarDescarte editando={editando} onSeguir={() => {}} onDescartar={() => {}} />)

  it('al crear, título y botón hablan de la operación', () => {
    const html = pintar(false)
    expect(html).toContain('¿Descartar la operación?')
    expect(html).toContain('>Descartar la operación</button>')
  })

  it('al editar, título y botón hablan de los cambios', () => {
    const html = pintar(true)
    expect(html).toContain('¿Descartar los cambios?')
    expect(html).toContain('>Descartar los cambios</button>')
  })
})
