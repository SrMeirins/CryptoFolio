import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient } from '@tanstack/react-query'
import { AvisoRecalculo, CifrasOcultas, CifrasPendientes } from './RecalculoViews'
import { anuncioRecalculo, textoAvance } from './textoAvance'
import { consultarRecalculo, recalculoEnCurso } from '../../hooks/useRecalculo'
import { portfolioApi } from '../../api/portfolio'

// Recálculo tras restaurar (#712): aviso, avance y cifras ocultas.
describe('aviso de recálculo (#712)', () => {
  it('en curso: dice que las cifras no son definitivas y muestra el avance', () => {
    const html = renderToStaticMarkup(<AvisoRecalculo estado={{ estado: 'en-curso', fase: 'fifo', done: 30, total: 120 }} onRecalcular={vi.fn()} />)
    expect(html).toContain('Recalculando tus ganancias y pérdidas, las cifras no son definitivas')
    expect(html).toContain('role="progressbar"')
    expect(html).toContain('aria-valuenow="25"')
    expect(html).not.toContain('<button')
  })

  it('buscando precios: barra sin porcentaje', () => {
    const e = { estado: 'en-curso', fase: 'precios', done: 0, total: 0 } as const
    expect(textoAvance(e)).toBe('Buscando precios históricos')
    const html = renderToStaticMarkup(<AvisoRecalculo estado={e} onRecalcular={vi.fn()} />)
    expect(html).not.toContain('aria-valuenow')
    expect(html).toContain('refresh-bar')
    expect(html).not.toContain('w-1/3')
  })

  it('fallido: es una alerta y ofrece recalcular', () => {
    const html = renderToStaticMarkup(<AvisoRecalculo estado={{ estado: 'fallido' }} onRecalcular={vi.fn()} />)
    expect(html).toContain('role="alert"')
    expect(html).toContain('No se han podido calcular tus ganancias y pérdidas')
    expect(html).toContain('Recalcular las cifras')
  })

  it('mientras se reintenta, el botón sigue montado, ocupado y deshabilitado', () => {
    const html = renderToStaticMarkup(<AvisoRecalculo estado={{ estado: 'fallido' }} onRecalcular={vi.fn()} recalculando />)
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-busy="true"/)
  })

  it('la región anunciada dice en curso y terminado', () => {
    expect(anuncioRecalculo({ estado: 'en-curso', fase: 'precios', done: 0, total: 0 }, true)).toContain('en curso')
    expect(anuncioRecalculo({ estado: 'ok' }, true)).toContain('terminado')
    expect(anuncioRecalculo({ estado: 'ok' }, false)).toBe('')
  })

  it('en lugar de las cifras no pinta ceros ni vacíos', () => {
    const html = renderToStaticMarkup(<CifrasPendientes estado="en-curso" />)
    expect(html).toContain('Cifras pendientes del recálculo')
    expect(html).not.toMatch(/0,00|Sin activos/)
  })

  it('fallido: el hueco no promete que aparecerán y manda a «Recalcular las cifras»', () => {
    const html = renderToStaticMarkup(<CifrasPendientes estado="fallido" />)
    expect(html).toContain('Recalcular las cifras')
    expect(html).not.toMatch(/Aparecerán|lucide-hourglass/)
  })

  it('sin respuesta del estado: carga; si falla, el error con reintento; nunca ceros', () => {
    const cargando = renderToStaticMarkup(<CifrasOcultas recalculo={{ estado: undefined, error: null, reintentar: vi.fn() }} />)
    expect(cargando).toContain('aria-label="Cargando las cifras"')
    const fallo = renderToStaticMarkup(<CifrasOcultas recalculo={{ estado: undefined, error: new Error('x'), reintentar: vi.fn() }} />)
    expect(fallo).toContain('el estado de las cifras')
    expect(fallo).toContain('Reintentar')
  })

  it('restaurar y deshacer saben si hay un recálculo en curso', () => {
    const client = new QueryClient()
    expect(recalculoEnCurso(client)).toBe(false)
    client.setQueryData(['fifo-estado'], { estado: 'en-curso', fase: 'fifo', done: 1, total: 2 })
    expect(recalculoEnCurso(client)).toBe(true)
  })

  it('al pasar a ok se reinician las demás consultas y no se espera a que terminen', async () => {
    const client = new QueryClient()
    client.setQueryData(['fifo-estado'], { estado: 'en-curso', fase: 'fifo', done: 1, total: 2 })
    client.setQueryData(['fifo-lots'], [])
    // Una consulta activa que no acaba nunca: no debe retener el estado.
    const lenta = client.getQueryCache().build(client, { queryKey: ['fiscal-modelo721'], queryFn: () => new Promise(() => {}) })
    lenta.setData('viejo')
    const get = vi.spyOn(portfolioApi, 'getRecalculo').mockResolvedValue({ estado: 'ok' })
    expect(await consultarRecalculo(client)).toEqual({ estado: 'ok' })
    expect(client.getQueryData(['fifo-lots'])).toBeUndefined()
    expect(client.getQueryData(['fiscal-modelo721'])).toBeUndefined()
    expect(client.getQueryData(['fifo-estado'])).toEqual({ estado: 'en-curso', fase: 'fifo', done: 1, total: 2 })

    // Si ya estaba en ok no se reinicia nada.
    client.setQueryData(['fifo-estado'], { estado: 'ok' })
    client.setQueryData(['fifo-lots'], ['dato'])
    await consultarRecalculo(client)
    expect(client.getQueryData(['fifo-lots'])).toEqual(['dato'])
    get.mockRestore()
  })
})
