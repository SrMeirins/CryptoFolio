// Salida temprana del backend (#729). Algunos fallos de arranque llevan un
// código propio y un mensaje pensado para quien usa la app (la base es de una
// versión más nueva; no se pudo hacer la copia previa a migrar). Deben llegar al
// diálogo de error tal cual, sin el volcado técnico del resto de fallos.
// Los códigos son los de backend/src/db/run-migrations.ts y
// backend/src/modules/backup/copiaPreviaMigracion.ts.

export const EXIT_ESQUEMA_MAS_NUEVO = 20;
export const EXIT_COPIA_PREVIA_FALLIDA = 21;

/** Texto de la línea `[FATAL] ...` del stderr del backend, si la hay. */
function mensajeFatal(stderr: string): string | null {
  const m = /\[FATAL\]\s*(.+)/.exec(stderr);
  return m ? m[1].trim() : null;
}

export function mensajeSalidaTemprana(code: number | null, stderr: string): string {
  if (code === EXIT_ESQUEMA_MAS_NUEVO || code === EXIT_COPIA_PREVIA_FALLIDA) {
    const msg = mensajeFatal(stderr);
    if (msg) return msg;
  }
  return `El backend terminó inesperadamente (código ${code}).\n\n`
    + (stderr ? `Error:\n${stderr}` : 'Sin detalles adicionales en los logs.');
}
