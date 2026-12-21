import { createHash } from 'node:crypto';

// Clave de idempotencia del alta manual (#713). Si la respuesta de un alta se
// pierde (corte de red, tiempo agotado), el cliente la reintenta con la misma
// clave y recibe la misma respuesta, sin crear un duplicado. Un reintento que
// llega mientras la primera petición sigue en curso espera a su resultado.
// Se guarda en memoria, sin migración: un reinicio del servidor olvida las
// claves, y solo se recuerdan las altas que se guardaron (2xx).

export const CABECERA_IDEMPOTENCIA = 'idempotency-key';

/** Formato admitido: el de un UUID o cualquier identificador opaco de 16 a 128 caracteres. */
const FORMATO_CLAVE = /^[A-Za-z0-9_-]{16,128}$/;

export const VIGENCIA_CLAVE_MS = 24 * 60 * 60 * 1000;
export const MAX_CLAVES = 1000;

export interface Respuesta { status: number; body: unknown }

interface Entrada { huella: string; caduca: number; resultado: Promise<Respuesta>; pendiente: boolean }

const entradas = new Map<string, Entrada>();

export function claveValida(clave: string): boolean {
  return FORMATO_CLAVE.test(clave);
}

/**
 * Huella de los datos ya validados: la misma clave con otros datos es un error
 * del cliente. Los validados salen siempre en el orden del esquema, así que no
 * depende del orden de las claves del cuerpo ni de campos que se descartan.
 */
export function huellaDe(datos: unknown): string {
  return createHash('sha256').update(JSON.stringify(datos ?? null)).digest('hex');
}

function purgar(ahora: number): void {
  // El Map conserva el orden de alta: sobran las más antiguas. Una petición sin
  // resultado no se olvida nunca: su reintento se ejecutaría a la vez que ella.
  for (const [clave, e] of entradas) {
    if (!e.pendiente && (e.caduca <= ahora || entradas.size >= MAX_CLAVES)) entradas.delete(clave);
  }
}

/**
 * Ejecuta `ejecutar` una sola vez por clave. Sin clave, siempre. Con la misma
 * clave y otros datos, 422 sin ejecutar nada.
 */
export async function conIdempotencia(clave: string | undefined, huella: string, ejecutar: () => Promise<Respuesta>): Promise<Respuesta> {
  if (clave === undefined) return ejecutar();
  const ahora = Date.now();
  const previa = entradas.get(clave);
  if (previa && (previa.pendiente || previa.caduca > ahora)) {
    if (previa.huella !== huella) {
      return { status: 422, body: { error: 'La clave de idempotencia ya se usó con otros datos.' } };
    }
    return previa.resultado;
  }
  purgar(ahora);
  const resultado = ejecutar();
  const entrada: Entrada = { huella, caduca: ahora + VIGENCIA_CLAVE_MS, resultado, pendiente: true };
  entradas.set(clave, entrada);
  const olvidar = () => { if (entradas.get(clave) === entrada) entradas.delete(clave); };
  try {
    const r = await resultado;
    entrada.pendiente = false;
    // Lo que no se guardó (datos no válidos, conflicto) se puede reintentar.
    if (r.status < 200 || r.status >= 300) olvidar();
    return r;
  } catch (e) {
    olvidar();
    throw e;
  }
}

/** Solo para los tests. */
export function olvidarClaves(): void {
  entradas.clear();
}
