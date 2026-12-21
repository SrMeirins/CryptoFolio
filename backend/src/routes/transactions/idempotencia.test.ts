import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_CLAVES, VIGENCIA_CLAVE_MS, claveValida, conIdempotencia, huellaDe, olvidarClaves } from './idempotencia';

// Clave de idempotencia del alta manual (#713), sin base de datos.
const ok = (id: string) => async () => ({ status: 200, body: { id } });

describe('conIdempotencia', () => {
  afterEach(() => { olvidarClaves(); vi.useRealTimers(); });

  it('sin clave ejecuta siempre', async () => {
    const f = vi.fn(ok('a'));
    await conIdempotencia(undefined, 'h', f);
    await conIdempotencia(undefined, 'h', f);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('con la misma clave y los mismos datos ejecuta una vez y repite la respuesta', async () => {
    const f = vi.fn(ok('a'));
    const r1 = await conIdempotencia('clave-de-prueba-000001', 'h', f);
    const r2 = await conIdempotencia('clave-de-prueba-000001', 'h', f);
    expect(f).toHaveBeenCalledTimes(1);
    expect(r2).toEqual(r1);
  });

  it('un error o una respuesta no 2xx no consume la clave', async () => {
    await expect(conIdempotencia('clave-de-prueba-000002', 'h', async () => { throw new Error('x'); })).rejects.toThrow('x');
    await conIdempotencia('clave-de-prueba-000002', 'h', async () => ({ status: 400, body: {} }));
    const f = vi.fn(ok('b'));
    await conIdempotencia('clave-de-prueba-000002', 'h', f);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('la clave caduca a las 24 h', async () => {
    vi.useFakeTimers();
    const f = vi.fn(ok('c'));
    await conIdempotencia('clave-de-prueba-000003', 'h', f);
    vi.advanceTimersByTime(VIGENCIA_CLAVE_MS + 1);
    await conIdempotencia('clave-de-prueba-000003', 'h', f);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('guarda como mucho MAX_CLAVES: olvida las más antiguas', async () => {
    for (let i = 0; i <= MAX_CLAVES; i++) await conIdempotencia(`clave-de-prueba-${String(i).padStart(6, '0')}`, 'h', ok(String(i)));
    const f = vi.fn(ok('d'));
    await conIdempotencia('clave-de-prueba-000000', 'h', f);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('no olvida una petición sin resultado: ni por el límite de claves ni por caducar', async () => {
    vi.useFakeTimers();
    let responder!: () => void;
    const f = vi.fn(() => new Promise<{ status: number; body: unknown }>(r => { responder = () => r({ status: 200, body: { id: 'lenta' } }); }));
    const primera = conIdempotencia('clave-de-prueba-lenta-01', 'h', f);
    for (let i = 0; i <= MAX_CLAVES; i++) await conIdempotencia(`clave-de-prueba-${String(i).padStart(6, '0')}`, 'h', ok(String(i)));
    vi.advanceTimersByTime(VIGENCIA_CLAVE_MS + 1);
    const reintento = conIdempotencia('clave-de-prueba-lenta-01', 'h', f);
    responder();
    expect(await reintento).toEqual(await primera);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('valida el formato y la huella no depende de nada más que los datos', () => {
    expect(claveValida('5f0c3a2e-1b7d-4c1e-9a55-3f1d2c4b6a01')).toBe(true);
    expect(claveValida('corta')).toBe(false);
    expect(claveValida('con espacios y más de dieciséis')).toBe(false);
    expect(huellaDe({ a: 1 })).toBe(huellaDe({ a: 1 }));
    expect(huellaDe({ a: 1 })).not.toBe(huellaDe({ a: 2 }));
  });
});
