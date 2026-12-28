const BASE = '/api'

// Timeout explícito en toda petición de este cliente: sin esto, un backend
// colgado (o un proxy de red que no cierra la conexión) deja la UI en
// "cargando" para siempre sin ningún error visible. 30s es generoso para un
// backend local/Docker. El único flujo realmente largo de la app (import de
// CSV, que puede tardar varios minutos con backoff de CoinGecko) no usa este
// cliente — llama a fetch directamente (ver pages/Import.tsx) precisamente
// para no estar sujeto a este límite.
const REQUEST_TIMEOUT_MS = 30_000

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const externa = options?.signal ?? undefined
  // Señal externa ya abortada (p. ej. la de React Query): se relanza tal cual, no es un tiempo agotado.
  if (externa?.aborted) throw new DOMException('Petición cancelada', 'AbortError')
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  // Sin AbortSignal.any (Chrome 116, Safari 17.4): la señal externa se enlaza a mano con el límite propio.
  const cancelar = () => controller.abort()
  externa?.addEventListener('abort', cancelar)
  let res: Response
  try {
    res = await fetch(`${BASE}${path}`, {
      ...options,
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', ...options?.headers },
    })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      if (externa?.aborted) throw err
      throw new Error(`Tiempo de espera agotado (${REQUEST_TIMEOUT_MS / 1000}s) al llamar a ${path}`, { cause: err })
    }
    throw err
  } finally {
    clearTimeout(timeout)
    externa?.removeEventListener('abort', cancelar)
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }))
    throw new ApiError(res.status, body?.error || res.statusText, body)
  }
  // 204 sin cuerpo (p. ej. al borrar): no hay JSON que leer (#369).
  if (res.status === 204) return undefined as T
  return res.json()
}

/**
 * Error de la API con su código HTTP y el cuerpo de la respuesta (#369): sigue
 * siendo un Error (mismo mensaje que antes), pero permite distinguir, p. ej.,
 * un 409 de nombre repetido.
 */
export class ApiError extends Error {
  constructor(public readonly status: number, message: string, public readonly body: unknown) {
    super(message)
    this.name = 'ApiError'
  }
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown, headers?: Record<string, string>, signal?: AbortSignal) =>
    request<T>(path, { method: 'POST', body: body ? JSON.stringify(body) : undefined, headers, signal }),
  put: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PUT', body: body ? JSON.stringify(body) : undefined }),
  patch: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PATCH', body: body ? JSON.stringify(body) : undefined }),
  delete: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'DELETE', body: body ? JSON.stringify(body) : undefined }),
}


/**
 * Descarga de un fichero generado por la API (#547): el contenido y el nombre
 * que propone el servidor en Content-Disposition. Mismo manejo de errores que
 * `request`, con más tiempo: un PDF o un Excel de un año largo tarda más.
 */
export async function descargarFichero(path: string, nombrePorDefecto: string): Promise<{ blob: Blob; nombre: string }> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 120_000)
  let res: Response
  try {
    res = await fetch(`${BASE}${path}`, { signal: controller.signal })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Tiempo de espera agotado (120s) al generar el fichero', { cause: err })
    }
    throw err
  } finally {
    clearTimeout(timeout)
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }))
    throw new ApiError(res.status, body?.error || res.statusText, body)
  }
  const nombre = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? nombrePorDefecto
  return { blob: await res.blob(), nombre }
}
