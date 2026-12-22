import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

// Búsqueda en el catálogo de CoinGecko (#677), con el proveedor simulado:
// resultados ordenados y limitados, caché, límite por minuto, fallo y tiempo
// máximo. Datos sintéticos.

vi.mock('../../db/client', () => ({ db: { query: vi.fn() } }));
process.env.COINGECKO_MIN_INTERVAL_MS = '0';
process.env.COINGECKO_BASE_URL = 'https://proveedor.test/api/v3';
const { buscarEnCatalogo, precioDelCatalogo, reiniciarCatalogo, consultaCatalogoSchema, DemasiadasBusquedas, CatalogoNoDisponible, LIMITE_RESULTADOS, MAX_BUSQUEDAS_MINUTO } = await import('./catalogoCoinGecko');

const respuesta = (coins: unknown[]) => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({ coins }) }) as unknown as Response;

describe('buscarEnCatalogo (#677)', () => {
  beforeEach(() => { reiniciarCatalogo(); });
  afterEach(() => { vi.unstubAllGlobals(); delete process.env.COINGECKO_CATALOGO_TIMEOUT_MS; });

  it('distingue símbolos repetidos por nombre e identificador, los más capitalizados primero', async () => {
    const fetchMock = vi.fn(async (_url: string) => respuesta([
      { id: 'pepe-falso', symbol: 'pepe', name: 'Pepe Falso', market_cap_rank: null },
      { id: 'pepe', symbol: 'pepe', name: 'Pepe', market_cap_rank: 30 },
      { id: 'raro"<script>', symbol: 'x', name: 'Malicioso', market_cap_rank: 1 },
    ]));
    vi.stubGlobal('fetch', fetchMock);
    const r = await buscarEnCatalogo('pepe');
    expect(r).toEqual([
      { id: 'pepe', symbol: 'PEPE', name: 'Pepe', rank: 30 },
      { id: 'pepe-falso', symbol: 'PEPE', name: 'Pepe Falso', rank: null },
    ]);
    expect(String(fetchMock.mock.calls[0][0])).toBe('https://proveedor.test/api/v3/search?query=pepe');
  });

  it(`devuelve como mucho ${LIMITE_RESULTADOS} resultados`, async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respuesta(Array.from({ length: 40 }, (_, i) => ({ id: `moneda-${i}`, symbol: `M${i}`, name: `Moneda ${i}`, market_cap_rank: i + 1 })))));
    expect(await buscarEnCatalogo('moneda')).toHaveLength(LIMITE_RESULTADOS);
  });

  it('repetir la misma búsqueda usa la caché, sin otra consulta', async () => {
    const fetchMock = vi.fn(async () => respuesta([{ id: 'bitcoin', symbol: 'btc', name: 'Bitcoin', market_cap_rank: 1 }]));
    vi.stubGlobal('fetch', fetchMock);
    await buscarEnCatalogo('Bitcoin');
    await buscarEnCatalogo('bitcoin');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it(`limita a ${MAX_BUSQUEDAS_MINUTO} búsquedas por minuto`, async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respuesta([])));
    const t = 1_000_000;
    for (let i = 0; i < MAX_BUSQUEDAS_MINUTO; i++) await buscarEnCatalogo(`b${i}`, t + i);
    await expect(buscarEnCatalogo('otra', t + 100)).rejects.toBeInstanceOf(DemasiadasBusquedas);
    // Pasado el minuto, se puede volver a buscar.
    await expect(buscarEnCatalogo('otra', t + 61_000)).resolves.toEqual([]);
  });

  it('búsqueda y precio del día tienen cupos separados (#551): agotar uno no bloquea el otro', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (String(url).includes('/history')
      ? ({ ok: true, status: 200, headers: new Headers(), json: async () => ({ market_data: { current_price: { eur: 2 } } }) }) as unknown as Response
      : respuesta([]))));
    const t = 2_000_000;
    for (let i = 0; i < MAX_BUSQUEDAS_MINUTO; i++) await precioDelCatalogo(`moneda-${i}`, '2024-01-01', t + i);
    expect(await precioDelCatalogo('moneda-extra', '2024-01-01', t + 50)).toBeNull();
    await expect(buscarEnCatalogo('sigue', t + 60)).resolves.toEqual([]);
    for (let i = 0; i < MAX_BUSQUEDAS_MINUTO - 1; i++) await buscarEnCatalogo(`s${i}`, t + 70 + i);
    await expect(buscarEnCatalogo('agotada', t + 90)).rejects.toBeInstanceOf(DemasiadasBusquedas);
  });

  it('si el proveedor falla, avisa con CatalogoNoDisponible', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, headers: new Headers(), json: async () => ({}) }) as unknown as Response));
    await expect(buscarEnCatalogo('fallo')).rejects.toBeInstanceOf(CatalogoNoDisponible);
  });

  it('una respuesta con otra forma no se acepta', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({ nada: true }) }) as unknown as Response));
    await expect(buscarEnCatalogo('forma')).rejects.toBeInstanceOf(CatalogoNoDisponible);
  });

  // El último: la petición colgada ocupa la cola compartida hasta que vence su propio tiempo máximo.
  it('si el proveedor tarda más del tiempo máximo, avisa con CatalogoNoDisponible', async () => {
    process.env.COINGECKO_CATALOGO_TIMEOUT_MS = '50';
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => { /* nunca responde */ })));
    await expect(buscarEnCatalogo('lento')).rejects.toBeInstanceOf(CatalogoNoDisponible);
  });
});

describe('consultaCatalogoSchema (#677)', () => {
  it.each(['btc', 'Pepe', 'shiba inu', 'usd-coin', 'ñandú'])('acepta «%s»', q => {
    expect(consultaCatalogoSchema.safeParse(q).success).toBe(true);
  });
  it.each(['', '   ', '<script>', 'a'.repeat(41), "btc' OR 1=1", '../etc'])('rechaza «%s»', q => {
    expect(consultaCatalogoSchema.safeParse(q).success).toBe(false);
  });
});
