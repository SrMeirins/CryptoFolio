import { db } from '../../db/client';
import type { SystemNotification } from '../notifications/collect';

// Aviso de la campana (#722): wallets renombradas por repetir el nombre de
// otra con distinta caja, al actualizar (migración 039) o al restaurar una
// copia antigua. Desaparece al cambiarles el nombre o borrarlas.

export interface FilaRenombrada { anterior: string; nuevo: string }

const MAX_EN_TEXTO = 3;

export function avisoRenombradas(filas: readonly FilaRenombrada[]): SystemNotification[] {
  if (filas.length === 0) return [];
  const lista = filas.slice(0, MAX_EN_TEXTO).map(f => `«${f.anterior}» ahora es «${f.nuevo}»`).join(', ')
    + (filas.length > MAX_EN_TEXTO ? ` (y ${filas.length - MAX_EN_TEXTO} más)` : '');
  const sujeto = filas.length === 1
    ? 'Una wallet repetía el nombre de otra con distinta caja y se ha renombrado'
    : `${filas.length} wallets repetían el nombre de otra con distinta caja y se han renombrado`;
  return [{
    id: 'wallets-renombradas', type: 'info', category: 'Wallets', count: filas.length,
    message: `${sujeto}: ${lista}. Sus operaciones no cambian. Puedes ${filas.length === 1 ? 'darle' : 'darles'} otro nombre en Ajustes, sección Wallets.`,
  }];
}

export async function avisosRenombradas(): Promise<SystemNotification[]> {
  const { rows } = await db.query<{ anterior: string; nuevo: string }>(
    `SELECT r.nombre_anterior AS anterior, w.name AS nuevo
     FROM wallets_renombradas r JOIN wallets w ON w.id = r.wallet_id AND w.name = r.nombre_nuevo
     ORDER BY r.renombrada_en, w.name`,
  );
  return avisoRenombradas(rows);
}
