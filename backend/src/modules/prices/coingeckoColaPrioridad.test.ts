import { describe, expect, it } from 'vitest';

// Cola de CoinGecko (#551): una consulta prioritaria (búsqueda del catálogo o
// precio del día que alguien espera en pantalla) pasa delante de las pendientes
// de fondo.

process.env.COINGECKO_MIN_INTERVAL_MS = '0';
const { enqueueCoinGeckoCall } = await import('./coingeckoClient');

describe('enqueueCoinGeckoCall con prioridad (#551)', () => {
  it('la prioritaria se atiende antes que las de fondo que esperaban', async () => {
    const orden: string[] = [];
    let soltar: () => void = () => undefined;
    const bloqueo = new Promise<void>(r => { soltar = r; });
    const enCurso = enqueueCoinGeckoCall(async () => { await bloqueo; orden.push('en curso'); });
    const fondo1 = enqueueCoinGeckoCall(async () => { orden.push('fondo 1'); });
    const fondo2 = enqueueCoinGeckoCall(async () => { orden.push('fondo 2'); });
    const busqueda = enqueueCoinGeckoCall(async () => { orden.push('búsqueda'); }, { prioritaria: true });
    soltar();
    await Promise.all([enCurso, fondo1, fondo2, busqueda]);
    expect(orden).toEqual(['en curso', 'búsqueda', 'fondo 1', 'fondo 2']);
  });
});
