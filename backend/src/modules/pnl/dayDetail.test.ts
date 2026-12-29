import { describe, expect, it, vi } from 'vitest';

// Detalle de un día del calendario (#216).
const { dailyMock, eventsMock, closesMock, liveMock } = vi.hoisted(() => ({
  dailyMock: vi.fn(), eventsMock: vi.fn(), closesMock: vi.fn(), liveMock: vi.fn(),
}));
vi.mock('./pnlService', async (orig) => ({ ...(await orig<typeof import('./pnlService')>()), getDailyPnl: dailyMock }));
vi.mock('./positions', async (orig) => ({ ...(await orig<typeof import('./positions')>()), loadPositionEvents: eventsMock }));
vi.mock('../prices/closePrices', async (orig) => ({ ...(await orig<typeof import('../prices/closePrices')>()), getCachedCloses: closesMock }));
// Zona de la aplicación (#389): la de por defecto, sin base de datos.
vi.mock('../time/appTimezone', async (orig) => ({ ...(await orig<typeof import('../time/appTimezone')>()), getAppTimezone: async () => 'Europe/Madrid' }));
vi.mock('../prices/liveFeed', () => ({ getAllLivePrices: liveMock }));

const { priceContributions, getDayDetail, getDaysDetail } = await import('./dayDetail');

describe('priceContributions', () => {
  const prices: Record<string, [number, number]> = { BTC: [100, 110], XRP: [2, 1.5] };
  const price = (a: string, w: 'prev' | 'day') => (prices[a] ? prices[a][w === 'prev' ? 0 : 1] : null);

  it('cantidad al cierre anterior × variación del precio, de mayor a menor', () => {
    const c = priceContributions(new Map([['BTC', 2], ['XRP', 100], ['EUR', 50]]), price, { prev: 1, day: 1 });
    expect(c).toEqual([{ asset: 'BTC', pnl: 20 }, { asset: 'XRP', pnl: -50 }]);   // el EUR no varía en EUR
  });

  it('agrupa los alias en su activo de precio y omite los activos sin precio', () => {
    const c = priceContributions(new Map([['WBTC', 1], ['BTC', 1], ['RARO', 9]]), price, { prev: 1, day: 1 });
    expect(c).toEqual([{ asset: 'BTC', pnl: 20 }]);
  });

  it('en USD incluye el efecto divisa del saldo en EUR', () => {
    const c = priceContributions(new Map([['EUR', 100]]), price, { prev: 1.1, day: 1.2 });
    expect(c).toEqual([{ asset: 'EUR', pnl: 10 }]);
  });
});

describe('getDayDetail', () => {
  const NOW = Date.UTC(2026, 9, 15, 12);
  const day = { date: '2026-10-10', value: 230, pnl: 15, pct: 7, inflow: 0, outflow: 0, complete: true, live: false };

  it('la suma de aportaciones y el resto cuadra con el P&L del día', async () => {
    dailyMock.mockResolvedValue({ days: [day] });
    eventsMock.mockResolvedValue([{ asset: 'BTC', at: Date.UTC(2026, 9, 1), delta: 2 }]);
    closesMock.mockResolvedValue(new Map([['BTC', new Map([['2026-10-09', 100], ['2026-10-10', 105]])]]));
    liveMock.mockReturnValue(new Map());
    const r = await getDayDetail('2026-10-10', 'EUR', NOW);
    expect(r).toMatchObject({ date: '2026-10-10', pnl: 15, contributions: [{ asset: 'BTC', pnl: 10 }], other: 5 });
    expect(closesMock).toHaveBeenCalledWith(['BTC'], '2026-10-09', '2026-10-10', 'Europe/Madrid');
  });

  it('hoy usa el precio en vivo; sin actividad ese día devuelve null', async () => {
    dailyMock.mockResolvedValue({ days: [{ ...day, date: '2026-10-15', pnl: 40, live: true }] });
    closesMock.mockResolvedValue(new Map([['BTC', new Map([['2026-10-14', 100]])]]));
    liveMock.mockReturnValue(new Map([['BTC', 120]]));
    expect((await getDayDetail('2026-10-15', 'EUR', NOW))?.contributions).toEqual([{ asset: 'BTC', pnl: 40 }]);
    dailyMock.mockResolvedValue({ days: [] });
    expect(await getDayDetail('2020-01-01', 'EUR', NOW)).toBeNull();
  });

  it('el lote da lo mismo que pedir cada día por separado y omite los días sin actividad (#739)', async () => {
    const d1 = { ...day, date: '2026-10-09', pnl: 5, value: 215 };
    const d2 = { ...day, date: '2026-10-10' };
    eventsMock.mockResolvedValue([{ asset: 'BTC', at: Date.UTC(2026, 9, 1), delta: 2 }, { asset: 'EUR', at: Date.UTC(2026, 9, 1), delta: 30 }]);
    closesMock.mockResolvedValue(new Map([['BTC', new Map([['2026-10-08', 98], ['2026-10-09', 100], ['2026-10-10', 105]])]]));
    liveMock.mockReturnValue(new Map());
    dailyMock.mockResolvedValue({ days: [d1, d2] });
    const unoAUno = [await getDayDetail('2026-10-09', 'EUR', NOW), await getDayDetail('2026-10-10', 'EUR', NOW)];
    dailyMock.mockClear(); eventsMock.mockClear(); closesMock.mockClear();
    const lote = await getDaysDetail(['2026-10-10', '2026-10-01', '2026-10-09'], 'EUR', NOW);
    expect(lote).toEqual(unoAUno);
    // Una sola serie, una carga de eventos y una lectura de cierres para todo el lote.
    expect(dailyMock).toHaveBeenCalledTimes(1);
    expect(dailyMock).toHaveBeenCalledWith({ from: '2026-10-01', to: '2026-10-10', currency: 'EUR' });
    expect(eventsMock).toHaveBeenCalledTimes(1);
    expect(closesMock).toHaveBeenCalledTimes(1);
  });

  it('omite los días anteriores a la primera operación aunque la serie devuelva uno con valor 0 (#739)', async () => {
    eventsMock.mockResolvedValue([{ asset: 'BTC', at: Date.UTC(2026, 9, 1), delta: 2 }]);
    closesMock.mockResolvedValue(new Map());
    liveMock.mockReturnValue(new Map());
    dailyMock.mockResolvedValue({ days: [{ ...day, date: '2026-09-20', value: 0, pnl: 0 }] });
    expect(await getDaysDetail(['2026-09-19', '2026-09-20'], 'EUR', NOW)).toEqual([]);
    dailyMock.mockResolvedValue({ days: [{ ...day, date: '2026-09-30', value: 0, pnl: 0 }, day] });
    expect((await getDaysDetail(['2026-09-30', '2026-10-10'], 'EUR', NOW)).map(d => d.date)).toEqual(['2026-10-10']);
  });

  it('sin fechas o sin actividad en ninguna devuelve una lista vacía', async () => {
    dailyMock.mockResolvedValue({ days: [] });
    expect(await getDaysDetail([], 'EUR', NOW)).toEqual([]);
    expect(await getDaysDetail(['2020-01-01'], 'EUR', NOW)).toEqual([]);
  });
});
