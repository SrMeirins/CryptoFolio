// Specs que escriben en el backend compartido (#744). Criterio: entra en la lista
// todo spec que, contra el backend real y sin interceptar con `page.route`,
//
// - crea o borra operaciones, wallets con operaciones, importaciones o copias:
//   cada escritura reprograma el recálculo del FIFO en segundo plano (#713) y deja
//   el estado global en «en-curso» hasta que termina, de modo que
//   `esperarRecalculo` de otro spec no llegaba a «ok»; ni
// - cambia estado compartido que otros specs leen: configuración
//   (`PUT /api/settings/config`), vistas guardadas, alertas o metas.
//
// También entra el spec que mide tiempos de pintado (#740, `dashboard-privacidad-rendimiento`):
// no escribe, pero con otros workers de Chromium en paralelo la mediana sube más de
// un 30 % y mide la carga de la máquina, no la app.
//
// `playwright.config.ts` los ejecuta en proyectos propios, después de todos los
// demás y encadenados de uno en uno, de modo que mientras uno escribe nadie más
// escribe ni lee. Un spec nuevo que haga algo de lo anterior debe añadirse aquí;
// `proyectosE2E.test.ts` detecta los casos más comunes y falla si falta.
export const ESCRITORES = [
  'alertas',
  'dashboard-diseno',
  'dashboard-privacidad-rendimiento',
  'fiscal-lotes-insuficientes',
  'fiscal-no-computable',
  'fiscal-traspaso-interno',
  'historial-tabla',
  'history-a11y',
  'history-traspaso-vinculo',
  'history-views',
  'import-bitvavo-ventas',
  'import-catalogar-desconocidas',
  'import-deposito-externo',
  'margen-devolucion-intereses',
  'metas',
  'modales-foco',
  'nueva-operacion',
  'pnl-activo-sin-cotizacion',
  'recalculo-escrituras',
  'recalculo-restaurar',
  'rendimientos-sin-precio',
  'retiro-pendiente-destino',
  'settings-wallets-borrado',
  'settings-wallets-direccion-red',
  'settings-wallets-nombre-caja',
] as const
