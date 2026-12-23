import type { Queryable } from '../backup/backupTables';
import { MAX_LENGTH_SHORT } from '../validation/textLength';

// Nombres de wallet únicos sin distinguir mayúsculas ni espacios de los
// extremos (#722): «AUD Ledger» y «aud ledger » serían casi idénticas en los
// selectores de destino. La regla es la del índice wallets_nombre_sin_caja:
// lower(btrim(name)).

/** Restricciones de la BD que impiden repetir un nombre (exacto, con distinta caja o la de las bases de 0.0.x). */
const RESTRICCIONES_NOMBRE = new Set(['wallets_name_key', 'wallets_name_unique', 'wallets_nombre_sin_caja']);

/** Nombre de otra wallet que ya usa `name` según la regla del índice, o null. */
export async function nombreOcupadoPor(q: Queryable, name: string, exceptoId?: string): Promise<string | null> {
  const { rows } = await q.query<{ name: string }>(
    `SELECT name FROM wallets WHERE lower(btrim(name)) = lower(btrim($1)) AND ($2::uuid IS NULL OR id <> $2::uuid) LIMIT 1`,
    [name, exceptoId ?? null],
  );
  return rows[0]?.name ?? null;
}

export function mensajeNombreRepetido(existente: string): string {
  return `Ya existe la wallet «${existente}»: elige otro nombre (no se distinguen mayúsculas y minúsculas)`;
}

/** Error de la BD por un nombre repetido (p. ej. dos altas a la vez con el mismo nombre). */
export function esNombreRepetido(err: unknown): boolean {
  const e = err as { code?: string; constraint?: string };
  return e.code === '23505' && RESTRICCIONES_NOMBRE.has(e.constraint ?? '');
}

/** btrim de PostgreSQL: solo espacios. */
const btrim = (s: string) => s.replace(/^ +| +$/g, '');

/** Clave del índice calculada en JS; para casar con la BD, mejor `clavesSegunBd`. */
export const claveNombre = (name: string) => btrim(name).toLowerCase();

/** Claves de los nombres con la misma lower() de la BD (depende de su locale). */
export async function clavesSegunBd(q: Queryable, nombres: readonly string[]): Promise<(name: string) => string> {
  const { rows } = await q.query<{ n: string; k: string }>(
    'SELECT n, lower(btrim(n)) AS k FROM unnest($1::text[]) AS n', [[...new Set(nombres)]]);
  const mapa = new Map(rows.map(r => [r.n, r.k]));
  return name => mapa.get(name) ?? claveNombre(name);
}

/** Primeros `n` caracteres (por punto de código, como left() de PostgreSQL). */
const recortar = (s: string, n: number) => Array.from(s).slice(0, n).join('');

export interface Renombrado { id: string; anterior: string; nuevo: string }

/**
 * Renombra las wallets que repiten el nombre de otra, con el mismo criterio
 * que la migración 039: se conserva la del sistema o la más antigua, y las
 * demás pasan a «nombre (2)», «nombre (3)»… sin chocar con ningún otro ni
 * pasar de 100 caracteres. Pura: devuelve las filas nuevas y los renombrados.
 */
export function renombrarDuplicados<T extends Record<string, unknown>>(
  filas: readonly T[], clave: (name: string) => string = claveNombre,
): { filas: T[]; renombrados: Renombrado[] } {
  const usados = new Set(filas.map(f => clave(String(f.name))));
  const orden = [...filas].sort((a, b) =>
    Number(Boolean(b.is_system)) - Number(Boolean(a.is_system))
    || fecha(a.created_at) - fecha(b.created_at)
    || String(a.id).localeCompare(String(b.id)));
  const vistos = new Set<string>();
  const nuevos = new Map<unknown, string>();
  const renombrados: Renombrado[] = [];
  for (const f of orden) {
    const nombre = String(f.name);
    const k = clave(nombre);
    if (!vistos.has(k)) { vistos.add(k); continue; }
    let n = 2;
    let sufijo = ` (${n})`;
    // La clave del nombre nuevo: la del anterior recortada igual, más el sufijo.
    while (usados.has(recortar(k, MAX_LENGTH_SHORT - sufijo.length) + sufijo)) sufijo = ` (${++n})`;
    const nuevo = recortar(btrim(nombre), MAX_LENGTH_SHORT - sufijo.length) + sufijo;
    const kNuevo = recortar(k, MAX_LENGTH_SHORT - sufijo.length) + sufijo;
    usados.add(kNuevo);
    vistos.add(kNuevo);
    nuevos.set(f.id, nuevo);
    renombrados.push({ id: String(f.id), anterior: nombre, nuevo });
  }
  return { filas: filas.map(f => (nuevos.has(f.id) ? { ...f, name: nuevos.get(f.id) } : f)), renombrados };
}

function fecha(v: unknown): number {
  const t = v instanceof Date ? v.getTime() : typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isNaN(t) ? Number.POSITIVE_INFINITY : t;
}
