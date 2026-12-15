import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient } from '@tanstack/react-query'
import { AvisoRecalculo, CifrasPendientes } from './RecalculoViews'
import { textoAvance } from './textoAvance'
import { consultarRecalculo } from '../../hooks/useRecalculo'
import { portfolioApi } from '../../api/portfolio'

// Recálculo tras restaurar (#712): aviso, avance y cifras ocultas.
describe('aviso de recálculo (#712)', () => {
  it('en curso: dice que las cifras no son definitivas y muestra el avance', () => {
    const html = renderToStaticMarkup(<AvisoRecalculo estado={{ estado: 'en-curso', fase: 'fifo', done: 30, total: 120 }} onRecalcular={vi.fn()} />)
    expect(html).toContain('role="status"')
    expect(html).toContain('Recalculando tus ganancias y pérdidas, las cifras no son definitivas')
    expect(html).toContain('role="progressbar"')
    expect(html).toContain('aria-valuenow="25"')
    expect(html).not.toContain('<button')
  })

  it('buscando precios: barra sin porcentaje', () => {
    const e = { estado: 'en-curso', fase: 'precios', done: 0, total: 0 } as const
    expect(textoAvance(e)).toBe('Buscando precios históricos')
    expect(renderToStaticMarkup(<AvisoRecalculo estado={e} onRecalcular={vi.fn()} />)).not.toContain('aria-valuenow')
  })

  it('fallido: es una alerta y ofrece recalcular', () => {
    const html = renderToStaticMarkup(<AvisoRecalculo estado={{ estado: 'fallido' }} onRecalcular={vi.fn()} />)
    expect(html).toContain('role="alert"')
    expect(html).toContain('El recálculo no ha terminado')
    expect(html).toContain('Recalcular')
  })

  it('en lugar de las cifras no pinta ceros ni vacíos', () => {
    const html = renderToStaticMarkup(<CifrasPendientes />)
    expect(html).toContain('Cifras pendientes del recálculo')
    expect(html).not.toMatch(/0,00|Sin activos/)
  })

  it('al pasar a ok se recargan todas las consultas antes de dar el estado', async () => {
    const client = new QueryClient()
    client.setQueryData(['fifo-estado'], { estado: 'en-curso', fase: 'fifo', done: 1, total: 2 })
    client.setQueryData(['fifo-lots'], [])
    const espia = vi.spyOn(client, 'invalidateQueries')
    const get = vi.spyOn(portfolioApi, 'getRecalculo').mockResolvedValue({ estado: 'ok' })
    expect(await consultarRecalculo(client)).toEqual({ estado: 'ok' })
    expect(espia).toHaveBeenCalledOnce()
    expect(client.getQueryState(['fifo-lots'])?.isInvalidated).toBe(true)
    expect(client.getQueryState(['fifo-estado'])?.isInvalidated).toBe(false)

    client.setQueryData(['fifo-estado'], { estado: 'ok' })
    await consultarRecalculo(client)
    expect(espia).toHaveBeenCalledOnce()
    get.mockRestore()
  })
})
