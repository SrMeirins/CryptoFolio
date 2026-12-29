import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createTestDatabase, TestDatabase } from '../test/setup-test-db';

// GET /api/v1/pnl/daily (#165): validación de parámetros y respuesta.
const { getDailyPnlMock, getIntradayPnlMock, getDayDetailMock, getDaysDetailMock } = vi.hoisted(() => ({
  getDailyPnlMock: vi.fn(), getIntradayPnlMock: vi.fn(), getDayDetailMock: vi.fn(), getDaysDetailMock: vi.fn(),
}));
vi.mock('../modules/pnl/pnlService', () => ({ getDailyPnl: getDailyPnlMock }));
vi.mock('../modules/pnl/intraday', () => ({ getIntradayPnl: getIntradayPnlMock }));
vi.mock('../modules/pnl/dayDetail', () => ({ getDayDetail: getDayDetailMock, getDaysDetail: getDaysDetailMock }));

let testDb: TestDatabase;
let app: import('express').Express;

describe('GET /api/v1/pnl/daily', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    app = (await import('../app')).default;
  });

  afterAll(async () => {
    if (testDb) await testDb.teardown();
  });

  it.each([
    ['fecha con formato inválido', '?from=01-01-2026'],
    ['fecha inexistente', '?from=2026-02-30'],
    ['from posterior a to', '?from=2026-03-01&to=2026-02-01'],
    ['to futura', '?to=2999-01-01'],
    ['rango de más de ~10 años', '?from=2010-01-01&to=2026-01-01'],
    ['parámetro desconocido', '?desde=2026-01-01'],
    ['parámetro repetido', '?from=2026-01-01&from=2026-01-02'],
    ['moneda no soportada', '?currency=GBP'],
  ])('400 con %s, sin calcular', async (_caso, query) => {
    getDailyPnlMock.mockClear();
    const res = await request(app).get(`/api/v1/pnl/daily${query}`);
    expect(res.status).toBe(400);
    expect(getDailyPnlMock).not.toHaveBeenCalled();
  });

  it('con parámetros válidos devuelve el resultado del servicio', async () => {
    const body = { from: '2026-01-01', to: '2026-01-31', timezone: 'Europe/Madrid', refreshing: false, totalPnl: 0, twrPct: 0, days: [] };
    getDailyPnlMock.mockResolvedValueOnce(body);
    const res = await request(app).get('/api/v1/pnl/daily?from=2026-01-01&to=2026-01-31');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ...body, serie: expect.any(String) });
    expect(getDailyPnlMock).toHaveBeenCalledWith({ from: '2026-01-01', to: '2026-01-31', currency: 'EUR' });
  });

  it('refresco incremental (#739): con la serie vigente solo los días desde since; con otra, la serie completa', async () => {
    const days = ['2026-01-01', '2026-01-02', '2026-01-03'].map(date => ({ date, value: 500 }));
    const body = { from: '2026-01-01', to: '2026-01-03', days, totalPnl: 1 };
    getDailyPnlMock.mockResolvedValue(body);
    const completa = await request(app).get('/api/v1/pnl/daily');
    expect(completa.body.days).toHaveLength(3);
    expect(completa.body.parcial).toBeUndefined();
    const serie: string = completa.body.serie;
    expect(serie).toMatch(/lotes:.*transacciones:.*#Europe\/Madrid#5\.00$/);
    const parcial = await request(app).get('/api/v1/pnl/daily').query({ since: '2026-01-02', serie });
    expect(parcial.body).toMatchObject({ parcial: true, serie, totalPnl: 1 });
    expect(parcial.body.days.map((d: { date: string }) => d.date)).toEqual(['2026-01-02', '2026-01-03']);
    const otra = await request(app).get('/api/v1/pnl/daily').query({ since: '2026-01-02', serie: 'otra' });
    expect(otra.body.days).toHaveLength(3);
    expect(otra.body.parcial).toBeUndefined();
    // Otro pico de valor cambia el umbral de %: la serie vuelve entera (los días antiguos pueden cambiar).
    getDailyPnlMock.mockResolvedValue({ ...body, days: [...days.slice(0, 2), { date: '2026-01-03', value: 5000 }] });
    const umbral = await request(app).get('/api/v1/pnl/daily').query({ since: '2026-01-02', serie });
    expect(umbral.body.parcial).toBeUndefined();
    expect(umbral.body.days).toHaveLength(3);
    expect(umbral.body.serie).toMatch(/#50\.00$/);
    getDailyPnlMock.mockResolvedValue(body);
    // Con un rango explícito no hay parcial: since se ignora.
    const rango = await request(app).get('/api/v1/pnl/daily').query({ from: '2026-01-01', since: '2026-01-02', serie });
    expect(rango.body.days).toHaveLength(3);
    getDailyPnlMock.mockReset();
  });

  it.each(['/daily?from=0001-01-01', '/day?date=1900-01-01', '/days?dates=0001-01-01'])('%s es 400, no 500', async ruta => {
    expect((await request(app).get(`/api/v1/pnl${ruta}`)).status).toBe(400);
  });

  it('since con formato inválido es 400', async () => {
    expect((await request(app).get('/api/v1/pnl/daily?since=ayer')).status).toBe(400);
  });

  it('un error interno devuelve un mensaje genérico', async () => {
    getDailyPnlMock.mockRejectedValueOnce(new Error('detalle interno sensible'));
    const res = await request(app).get('/api/v1/pnl/daily');
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('sensible');
  });
});

describe('GET /api/v1/pnl/intraday (#215)', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    app = (await import('../app')).default;
  });

  afterAll(async () => {
    if (testDb) await testDb.teardown();
  });

  it.each([
    ['moneda no soportada', '?currency=GBP'],
    ['parámetro desconocido', '?from=2026-01-01'],
  ])('400 con %s, sin calcular', async (_caso, query) => {
    getIntradayPnlMock.mockClear();
    const res = await request(app).get(`/api/v1/pnl/intraday${query}`);
    expect(res.status).toBe(400);
    expect(getIntradayPnlMock).not.toHaveBeenCalled();
  });

  it('devuelve la serie del servicio en la moneda pedida (EUR por defecto)', async () => {
    const body = { currency: 'USD', stepMinutes: 15, points: [] };
    getIntradayPnlMock.mockResolvedValueOnce(body);
    const res = await request(app).get('/api/v1/pnl/intraday?currency=USD');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(body);
    expect(getIntradayPnlMock).toHaveBeenCalledWith('USD');
    getIntradayPnlMock.mockResolvedValueOnce(body);
    await request(app).get('/api/v1/pnl/intraday');
    expect(getIntradayPnlMock).toHaveBeenLastCalledWith('EUR');
  });

  it('un error interno devuelve un mensaje genérico', async () => {
    getIntradayPnlMock.mockRejectedValueOnce(new Error('detalle interno sensible'));
    const res = await request(app).get('/api/v1/pnl/intraday');
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('sensible');
  });
});

describe('GET /api/v1/pnl/day (#216)', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    app = (await import('../app')).default;
  });

  afterAll(async () => {
    if (testDb) await testDb.teardown();
  });

  it.each([
    ['sin fecha', ''],
    ['fecha inexistente', '?date=2026-02-30'],
    ['fecha futura', '?date=2999-01-01'],
    ['moneda no soportada', '?date=2026-01-01&currency=GBP'],
    ['parámetro desconocido', '?date=2026-01-01&x=1'],
  ])('400 con %s, sin calcular', async (_caso, query) => {
    getDayDetailMock.mockClear();
    const res = await request(app).get(`/api/v1/pnl/day${query}`);
    expect(res.status).toBe(400);
    expect(getDayDetailMock).not.toHaveBeenCalled();
  });

  it('devuelve el detalle o 404 si no hubo actividad', async () => {
    getDayDetailMock.mockResolvedValueOnce({ date: '2026-01-01', pnl: 1, contributions: [], other: 1 });
    const ok = await request(app).get('/api/v1/pnl/day?date=2026-01-01&currency=USD');
    expect(ok.status).toBe(200);
    expect(getDayDetailMock).toHaveBeenCalledWith('2026-01-01', 'USD');
    getDayDetailMock.mockResolvedValueOnce(null);
    expect((await request(app).get('/api/v1/pnl/day?date=2020-01-01')).status).toBe(404);
  });

  it('un error interno devuelve un mensaje genérico', async () => {
    getDayDetailMock.mockRejectedValueOnce(new Error('detalle interno sensible'));
    const res = await request(app).get('/api/v1/pnl/day?date=2026-01-01');
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('sensible');
  });
});

describe('GET /api/v1/pnl/days (#739)', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    app = (await import('../app')).default;
  });
  afterAll(async () => { if (testDb) await testDb.teardown(); });

  it.each([
    ['sin fechas', ''],
    ['fecha con formato inválido', '?dates=01-01-2026'],
    ['una fecha inexistente en la lista', '?dates=2026-01-01,2026-02-30'],
    ['fecha futura', '?dates=2999-01-01'],
    ['más de 31 fechas', `?dates=${Array.from({ length: 32 }, (_, i) => `2026-01-${String(i + 1).padStart(2, '0')}`).join(',')}`],
    ['primera y última a más de 62 días', '?dates=2026-01-01,2026-04-01'],
    ['moneda no soportada', '?dates=2026-01-01&currency=GBP'],
    ['fecha anterior a 2009', '?dates=0001-01-01'],
    ['parámetro desconocido', '?dates=2026-01-01&from=2026-01-01'],
  ])('400 con %s, sin calcular', async (_caso, query) => {
    getDaysDetailMock.mockClear();
    const res = await request(app).get(`/api/v1/pnl/days${query}`);
    expect(res.status).toBe(400);
    expect(getDaysDetailMock).not.toHaveBeenCalled();
  });

  it('las fechas repetidas no cuentan para el máximo de 31', async () => {
    getDaysDetailMock.mockResolvedValueOnce([]);
    const repetidas = Array.from({ length: 40 }, () => '2026-01-01').join(',');
    expect((await request(app).get(`/api/v1/pnl/days?dates=${repetidas}`)).status).toBe(200);
    expect(getDaysDetailMock).toHaveBeenLastCalledWith(['2026-01-01'], 'EUR');
  });

  it('devuelve el detalle de todos los días en una consulta, y 200 con lista vacía sin actividad', async () => {
    getDaysDetailMock.mockResolvedValueOnce([{ date: '2026-01-02' }]);
    const res = await request(app).get('/api/v1/pnl/days?dates=2026-01-02,2026-01-01&currency=USD');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ currency: 'USD', days: [{ date: '2026-01-02' }] });
    expect(getDaysDetailMock).toHaveBeenCalledWith(['2026-01-02', '2026-01-01'], 'USD');
    getDaysDetailMock.mockResolvedValueOnce([]);
    const vacio = await request(app).get('/api/v1/pnl/days?dates=2026-01-01');
    expect(vacio.status).toBe(200);
    expect(vacio.body).toEqual({ currency: 'EUR', days: [] });
  });

  it('un error interno devuelve un mensaje genérico', async () => {
    getDaysDetailMock.mockRejectedValueOnce(new Error('detalle interno sensible'));
    const res = await request(app).get('/api/v1/pnl/days?dates=2026-01-01');
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('sensible');
  });
});
