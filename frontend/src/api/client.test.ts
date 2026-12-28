import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError } from './client'

// Cliente HTTP (#369): errores con su código y respuestas 204 sin cuerpo.
describe('api client', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('un error conserva el mensaje y expone el código y el cuerpo', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'Ya existe', id: 'x' }), { status: 409 })))
    const err = await api.post('/v1/historial/vistas', {}).catch((e: unknown) => e as Error)
    expect(err).toBeInstanceOf(ApiError)
    expect(err).toBeInstanceOf(Error)
    expect(err).toMatchObject({ message: 'Ya existe', status: 409, body: { id: 'x' } })
  })

  it('un 204 sin cuerpo no falla', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 204 })))
    await expect(api.delete('/v1/historial/vistas/1')).resolves.toBeUndefined()
  })
  it('con la señal externa ya abortada relanza el AbortError, no «Tiempo de espera agotado»', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const ctl = new AbortController()
    ctl.abort()
    const err = (await api.post('/x', {}, undefined, ctl.signal).catch((e: unknown) => e)) as Error
    expect(err).toBeInstanceOf(DOMException)
    expect(err.name).toBe('AbortError')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('abortar la señal externa en vuelo cancela la petición y no la presenta como tiempo agotado', async () => {
    vi.stubGlobal('fetch', vi.fn((_u: string, init: RequestInit) => new Promise((_r, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('abortada', 'AbortError')))
    })))
    const ctl = new AbortController()
    const p = api.post('/x', {}, undefined, ctl.signal).catch((e: Error) => e)
    ctl.abort()
    const err = (await p) as Error
    expect(err.name).toBe('AbortError')
    expect(err.message).not.toContain('Tiempo de espera')
  })
})
