// Textos de restaurar y volver atrás mientras se recalcula (#712).
export const ESPERA_RECALCULO = 'Hay un recálculo en curso: podrás restaurar o volver atrás cuando termine.'
export const MENSAJE_EN_CURSO = 'Se están recalculando las cifras. Podrás volver atrás en «Estado anterior» cuando termine.'

// Borrar todos los datos (#723): qué se borra, qué se conserva y qué recupera «Volver al estado anterior».
export const RESUMEN_BORRADO = 'Vacía operaciones, importaciones, lotes FIFO, cachés de precios, plan de ventas y declaraciones, y retira los activos sin uso. Antes guarda una copia: puedes volver atrás.'
export const ALCANCE_BORRADO = 'Se borran las operaciones, importaciones, lotes y déficits FIFO, las cachés de precios, las revisiones de cobertura, el plan de ventas, las declaraciones guardadas y los activos sin uso (salvo los que traen la app, tienen alertas o contratos de red, o tienen ajustes hechos a mano). Se conservan los ajustes, las alertas, las claves de servicio, las wallets y las redes. Antes, si hay datos que guardar, se guarda el estado actual: «Volver al estado anterior» (en Copias de seguridad, o «Deshacer» al terminar) recupera todo menos las cachés de precios y los déficits, que se vuelven a calcular. Esa copia conserva tus datos hasta que otra la sustituya (se guardan las 3 últimas), vuelvas a ella o la elimines en Copias de seguridad.'
export const SIN_DATOS_BORRADO = 'No había datos que guardar: la copia anterior no se ha tocado.'

// Copias previas (#864): qué las generó, para la lista de Copias de seguridad.
export const ORIGEN_COPIA_PREVIA = {
  restauracion: 'antes de restaurar una copia',
  'zona-horaria': 'antes de cambiar la zona horaria de una importación',
  borrado: 'antes de borrar todos los datos',
} as const
export const ORIGEN_DESCONOCIDO = 'Guardada sin origen registrado'

// Aviso al eliminar la copia más reciente o todas (#864): es la que usan los «Deshacer» de restaurar, borrar y corregir la zona horaria.
export const AVISO_SIN_DESHACER = 'Si acabas de restaurar, borrar o corregir la zona horaria, ya no podrás deshacerlo.'
