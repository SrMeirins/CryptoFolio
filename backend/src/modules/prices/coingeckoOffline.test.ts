import { describe, expect, it, vi, afterEach } from 'vitest';

// Modo sin red (#359) y simulación del alta manual (#866): sin red, cada consulta a CoinGecko falla
// al instante, así que no hay nada que espaciar ni que reintentar. Antes la cola dejaba 6,5 s entre
// consultas y fetchWithRetry dormía 3 s antes de repetir un fallo que nunca iba a cambiar: un activo
// nuevo con tres fechas sumaba más de 15 s y la vista previa se quedaba en «Calculando…» en la CI.

describe('CoinGecko sin red (PRICE_SOURCES_OFFLINE)', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); vi.resetModules(); });

  async function cargar() {
    vi.resetModules();
    return import('./coingeckoClient');
  }

  it('fetchWithRetry no reintenta ni duerme: falla al momento con el error de modo sin red', async () => {
    vi.stubEnv('PRICE_SOURCES_OFFLINE', 'true');
    const { fetchWithRetry } = await cargar();
    const { PriceSourcesOfflineError } = await import('./offlineMode');
    vi.useFakeTimers();
    const consulta = fetchWithRetry('https://api.coingecko.com/api/v3/search?query=X');
    const resultado = expect(consulta).rejects.toBeInstanceOf(PriceSourcesOfflineError);
    // Sin avanzar el reloj: si durmiera 3 s, la promesa seguiría pendiente y esto no se cumpliría.
    await resultado;
  });

  it('la cola no espacia las consultas: todas se atienden sin esperar el intervalo', async () => {
    vi.stubEnv('PRICE_SOURCES_OFFLINE', 'true');
    vi.stubEnv('COINGECKO_MIN_INTERVAL_MS', '');
    delete process.env.COINGECKO_MIN_INTERVAL_MS;
    const { enqueueCoinGeckoCall } = await cargar();
    vi.useFakeTimers();
    const hechas: number[] = [];
    const todas = Promise.all([1, 2, 3].map(n => enqueueCoinGeckoCall(async () => { hechas.push(n); })));
    // Un solo vaciado de microtareas, sin avanzar el reloj.
    await vi.advanceTimersByTimeAsync(0);
    await todas;
    expect(hechas).toEqual([1, 2, 3]);
  });

  it('con red (modo normal) la cola sigue espaciando las consultas', async () => {
    vi.stubEnv('PRICE_SOURCES_OFFLINE', 'false');
    delete process.env.COINGECKO_MIN_INTERVAL_MS;
    const { enqueueCoinGeckoCall } = await cargar();
    vi.useFakeTimers();
    const hechas: number[] = [];
    const todas = Promise.all([1, 2].map(n => enqueueCoinGeckoCall(async () => { hechas.push(n); })));
    await vi.advanceTimersByTimeAsync(0);
    expect(hechas).toEqual([1]);
    await vi.advanceTimersByTimeAsync(6_500);
    await todas;
    expect(hechas).toEqual([1, 2]);
  });
});
