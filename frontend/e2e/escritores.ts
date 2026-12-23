// Specs que escriben en el backend compartido de forma que dispara el recálculo
// del FIFO en segundo plano (#713): altas, borrados y restauraciones por API o
// con importaciones reales. Cada escritura reprograma el recálculo y deja el
// estado global en «en-curso» hasta que termina, y deja datos fiscales que otro
// spec en paralelo vería a medias (#744).
//
// `playwright.config.ts` los ejecuta en proyectos propios, después de todos los
// demás y encadenados de uno en uno, de modo que mientras uno espera con
// `esperarRecalculo` nadie más escribe ni lee. Un spec nuevo que cree o borre
// operaciones, wallets con operaciones, importaciones o copias reales debe
// añadirse aquí (comprueba `escritores.test.ts` que todos existen).
export const ESCRITORES = [
  'fiscal-lotes-insuficientes',
  'fiscal-no-computable',
  'fiscal-traspaso-interno',
  'history-a11y',
  'history-traspaso-vinculo',
  'import-bitvavo-ventas',
  'import-catalogar-desconocidas',
  'nueva-operacion',
  'recalculo-escrituras',
  'recalculo-restaurar',
  'rendimientos-sin-precio',
  'settings-wallets-borrado',
] as const
