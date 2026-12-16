import type { AnioFiscal } from '../fiscal/compensacion';
import { leerAvisoMotor, textoComisionMayor } from '../fifo/comisionMayor';
import { leerAvisoSinPrecio } from '../fifo/sinPrecio';

// Resumen estructurado de una importación (#324): lo pinta el cliente sin leer
// el texto del log. Módulo puro (sin BD).

export type TipoAvisoFifo = 'sin_compras' | 'transferencia' | 'lote_sintetico' | 'comision_mayor' | 'sin_precio' | 'otro';

export interface AvisoFifo {
  tipo: TipoAvisoFifo;
  activo: string | null;
  veces: number;
  /** Explicación en lenguaje claro, sin identificadores internos. */
  mensaje: string;
}

export interface ImpactoEjercicio { year: number; antes: number; despues: number }

export interface PrecioSinEncontrar { activo: string; fecha: string }

/** Desglose de un lote (#326): una importación registrada por archivo. */
export interface ArchivoImportado {
  importId: string; archivo: string; exchange: string; nuevas: number; duplicadas: number
  /** Importadas editadas a mano que el importador no ha tocado (#378). */
  editadas_respetadas?: number
  /** Filas de importaciones anteriores a las que se ha añadido su original (#374). */
  originales_completadas?: number
}

export interface ResumenImportacion {
  /** Primera importación del lote (compatibilidad con un solo archivo). */
  importId: string;
  archivos?: ArchivoImportado[];
  archivo: string;
  nuevas: number;
  duplicadas: number;
  precios: { necesarios: number; obtenidos: number; sinPrecio: PrecioSinEncontrar[] };
  avisos: AvisoFifo[];
  /** Filas de un tipo catalogado en el asistente que no se importan, para registrarlas a mano (#829). */
  catalogadasSinImportar?: { etiqueta: string; motivo: string; filas: number; mensaje: string; ejemplos: { fecha: string; activo: string; importe: number }[] }[];
  impacto: ImpactoEjercicio[];
}

const MENSAJES: Record<Exclude<TipoAvisoFifo, 'otro' | 'comision_mayor' | 'sin_precio'>, (activo: string) => string> = {
  sin_compras: a => `${a}: se vende o se gasta más de lo que consta comprado. Puede faltar un depósito o una importación anterior.`,
  transferencia: a => `${a}: se mueve más de lo que consta en la wallet de origen. Revisa las transferencias entre cuentas.`,
  lote_sintetico: a => `${a}: había saldo sin compras previas en esa cuenta; se asumió el precio de mercado. Puede faltar una transferencia interna.`,
};

function clasificar(texto: string): { tipo: Exclude<TipoAvisoFifo, 'comision_mayor' | 'sin_precio'>; activo: string | null } {
  let m = texto.match(/^(?:Sin lotes abiertos|Lotes insuficientes) para (\S+)/);
  if (m) return { tipo: 'sin_compras', activo: m[1] };
  m = texto.match(/^TRANSFER sin lotes suficientes para (\S+)/);
  if (m) return { tipo: 'transferencia', activo: m[1] };
  m = texto.match(/lote sintético creado para (\S+)/);
  if (m) return { tipo: 'lote_sintetico', activo: m[1] };
  m = texto.match(/\((?:[A-Z_]+) (\S+) @/);
  return { tipo: 'otro', activo: m ? m[1] : null };
}

/** Quita UUIDs, fechas ISO y cantidades técnicas de un mensaje del motor. */
function limpiar(texto: string): string {
  return texto
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '')
    .replace(/\s*\(tx\s*\)|tx=\s*|\(\s*\)/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function textoSinPrecioActivo(activo: string, veces: number): string {
  const ops = veces === 1 ? '1 operación valorada' : `${veces} operaciones valoradas`;
  return `${activo}: ${ops} a 0 € porque no había precio de mercado. Vuelve a calcular cuando haya conexión o indica el precio en la operación.`;
}

/** Agrupa errores y avisos del FIFO por tipo y activo, de más a menos frecuente. */
export function agruparAvisosFifo(errors: readonly string[], warnings: readonly string[]): AvisoFifo[] {
  const grupos = new Map<string, AvisoFifo>();
  for (const texto of [...errors, ...warnings]) {
    // Comisión mayor que lo cobrado (#704): un aviso por activo y día, con su fecha y sin el id.
    const comision = leerAvisoMotor(texto);
    if (comision) {
      const clave = `comision_mayor|${comision.asset}|${comision.fecha}`;
      const g = grupos.get(clave);
      if (g) { g.veces++; continue; }
      grupos.set(clave, { tipo: 'comision_mayor', activo: comision.asset, veces: 1, mensaje: textoComisionMayor(comision) });
      continue;
    }
    // Precio no disponible (#706): un aviso por activo, con el número de operaciones.
    const sinPrecio = leerAvisoSinPrecio(texto);
    if (sinPrecio) {
      const clave = `sin_precio|${sinPrecio.asset}`;
      const g = grupos.get(clave);
      if (g) { g.veces++; g.mensaje = textoSinPrecioActivo(sinPrecio.asset, g.veces); continue; }
      grupos.set(clave, { tipo: 'sin_precio', activo: sinPrecio.asset, veces: 1, mensaje: textoSinPrecioActivo(sinPrecio.asset, 1) });
      continue;
    }
    const { tipo, activo } = clasificar(texto);
    const clave = tipo === 'otro' ? `otro|${limpiar(texto)}` : `${tipo}|${activo}`;
    const g = grupos.get(clave);
    if (g) { g.veces++; continue; }
    grupos.set(clave, {
      tipo, activo, veces: 1,
      mensaje: tipo === 'otro' || !activo ? limpiar(texto) : MENSAJES[tipo](activo),
    });
  }
  return [...grupos.values()].sort((a, b) => b.veces - a.veces);
}

/** Ejercicios cuyo G/P neto cambia con la importación (diferencia de al menos un céntimo). */
export function impactoPorEjercicio(antes: readonly AnioFiscal[], despues: readonly AnioFiscal[]): ImpactoEjercicio[] {
  const previo = new Map(antes.map(a => [a.year, a.netoGP]));
  const years = new Set([...antes.map(a => a.year), ...despues.map(d => d.year)]);
  const posterior = new Map(despues.map(d => [d.year, d.netoGP]));
  return [...years]
    .map(year => ({ year, antes: previo.get(year) ?? 0, despues: posterior.get(year) ?? 0 }))
    .filter(i => Math.abs(i.despues - i.antes) >= 0.005)
    .sort((a, b) => b.year - a.year);
}
