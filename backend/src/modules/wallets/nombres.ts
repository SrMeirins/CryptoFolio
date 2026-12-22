import type { Queryable } from '../backup/backupTables';

// Nombres de wallet únicos sin distinguir mayúsculas (#722): «AUD Ledger» y
// «aud ledger» serían casi idénticas en los selectores de destino.

/** Restricciones de la BD que impiden repetir un nombre (exacto o con distinta caja). */
const RESTRICCIONES_NOMBRE = new Set(['wallets_name_key', 'wallets_nombre_sin_caja']);

/** Nombre de otra wallet que ya usa `name` sin distinguir mayúsculas, o null. */
export async function nombreOcupadoPor(q: Queryable, name: string, exceptoId?: string): Promise<string | null> {
  const { rows } = await q.query<{ name: string }>(
    `SELECT name FROM wallets WHERE lower(name) = lower($1) AND ($2::uuid IS NULL OR id <> $2::uuid) LIMIT 1`,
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

export interface Renombrado { id: string; anterior: string; nuevo: string }

/**
 * Renombra las wallets que repiten el nombre de otra con distinta caja, con el
 * mismo criterio que la migración 039: se conserva la del sistema o la más
 * antigua, y las demás pasan a «nombre (2)», «nombre (3)»… sin chocar con
 * ningún otro. Pura: devuelve las filas nuevas y los renombrados.
 */
export function renombrarDuplicados<T extends Record<string, unknown>>(
  filas: readonly T[],
): { filas: T[]; renombrados: Renombrado[] } {
  const usados = new Set(filas.map(f => String(f.name).toLowerCase()));
  const orden = [...filas].sort((a, b) =>
    Number(Boolean(b.is_system)) - Number(Boolean(a.is_system))
    || fecha(a.created_at) - fecha(b.created_at)
    || String(a.id).localeCompare(String(b.id)));
  const vistos = new Set<string>();
  const nuevos = new Map<unknown, string>();
  const renombrados: Renombrado[] = [];
  for (const f of orden) {
    const nombre = String(f.name);
    const clave = nombre.toLowerCase();
    if (!vistos.has(clave)) { vistos.add(clave); continue; }
    let k = 2;
    while (usados.has(`${clave} (${k})`)) k++;
    const nuevo = `${nombre} (${k})`;
    usados.add(nuevo.toLowerCase());
    vistos.add(nuevo.toLowerCase());
    nuevos.set(f.id, nuevo);
    renombrados.push({ id: String(f.id), anterior: nombre, nuevo });
  }
  return { filas: filas.map(f => (nuevos.has(f.id) ? { ...f, name: nuevos.get(f.id) } : f)), renombrados };
}

function fecha(v: unknown): number {
  const t = v instanceof Date ? v.getTime() : typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isNaN(t) ? Number.POSITIVE_INFINITY : t;
}
