# Changelog

Todos los cambios notables de CryptoFolio se documentan aquí.

El formato sigue [Keep a Changelog](https://keepachangelog.com/es/1.1.0/)
y el proyecto usa [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [Unreleased]

## [1.2.0] - 2026-12-07

### Añadido

#### Importar

- Copia de seguridad cifrada antes de importar, activada por defecto. Si la copia falla, no se importa nada; sin copias configuradas, se avisa y se sigue. Se activa o desactiva en «Más opciones» o en Ajustes, Datos (#550).
- Registro de la importación descargable al terminar (o si falla), en texto plano y sin importes, direcciones, hashes ni nombres de archivo (#550).
- Recordatorio en la campana para volver a importar pasados 7, 14, 30 (por defecto), 60 o 90 días desde la última importación, o nunca. Se silencia y se descarta como cualquier aviso y se configura también en Ajustes, Datos (#550).
- Guía de exportación con pasos cortos y esquemas propios, plegada por exchange y sin capturas de terceros (#549).

#### Nueva operación

- Acceso desde un «+» morado en la barra superior, el botón «Nueva operación» de las cabeceras de Historial e Importar y el atajo N en cualquier pantalla (#551).
- Paso 1 con los tipos en tarjetas con icono y nombre, buscador, filtros por grupo (compras, ventas, movimientos e ingresos) y los usados hace poco, con los nombres fiscales de Historial (#551).
- Resumen en vivo con el efecto en la cartera y la ganancia o pérdida estimada, calculada con el mismo FIFO global que al guardar, incluida la comisión de red de un traspaso o una retirada y el coste del lote de un depósito o una compra con EUR (#551, #676).
- Selector de activo con búsqueda por símbolo y nombre (en las salidas, solo los activos con saldo en la wallet de origen); «Otro activo» para un símbolo nuevo (#551).
- Búsqueda en el catálogo de CoinGecko de un activo que no está en tu lista, con una sola consulta, mostrando símbolo, nombre e identificador para distinguir los símbolos repetidos; el activo se registra solo al guardar la operación y su precio se busca por ese identificador (#677).
- «Traspaso» entre dos wallets propias, con origen, destino distinto del origen, la cantidad y la comisión de red opcional; se guarda igual que los traspasos importados y el FIFO mueve los lotes con su coste y su fecha (#676).
- Ayudas para rellenar: wallets con búsqueda y saldo, botón «Máx.», precio del día con su estado (consultando, obtenido con fuente y día, sin precio o introducido a mano), «Usar total», «Ahora» en la fecha, un pie que dice qué falta y las últimas wallets y comisión de cada tipo recordadas (#551).
- El hash de la transacción se guarda y se valida (#551).

### Cambiado

#### Importar

- La cabecera sigue el paso del asistente. El estado de las importaciones da por exchange un resumen («Al día», «Faltan N meses» o «Reimportar») y una rejilla de meses con leyenda; huecos, retiradas y cuentas van en un detalle plegable (#549).
- El historial dice en cada archivo el exchange, la fecha, las operaciones nuevas y repetidas y si no aportó nada; su detalle trae el periodo, el desglose y «Deshacer importación», con aviso de lo borrado y estado vacío propio (#549).
- Ningún texto informativo baja de 14 px; fechas legibles en la revisión, «operaciones» y «repetidas» en toda la pestaña y guía sin flechas ni jerga (#549).

#### Nueva operación

- Diálogo rehecho: formulario en filas de dos (activo y cantidad, origen y destino), mismo orden de campos en todos los tipos, «Más datos» plegado, alto fijo sin saltos entre pasos y resumen con las cifras clave grandes y el detalle plegado (#551).
- Cada tipo pide solo los datos que se guardan: fuera el campo «Exchange» y el precio por unidad donde el motor valora a mercado; el depósito y la retirada de EUR piden el importe (#551).
- «Retirada» pide la wallet de destino, con «Wallet externa» como opción; «Transferencia entre subcuentas» queda solo para editar las que crea el importador (#676).
- Cerrar con algo escrito pide confirmar el descarte (#551).
- El aviso de saldo insuficiente va junto a la cantidad, con los lotes en la fecha de la operación, y no impide guardar (#551).
- En móvil, el resumen es una barra de una línea que se despliega, el pie dice cuántos campos faltan y hay objetivos táctiles de 44 px y textos de 14 px como mínimo (#551).
- El precio del día es por unidad y del día UTC, como en el cálculo; las wallets se ordenan por saldo y las vacías se atenúan; la fecha va en horas y minutos; los campos tienen más contraste en tema claro (#551).
- La pantalla final muestra el efecto de la operación guardada, con «Ver en Historial» (#551).
- Campos obligatorios con asterisco y la palabra «obligatorio»; el catálogo de tipos recupera sus tildes y dice «Comisión» donde decía «Fee» (#551).

#### General

- Todos los iconos de la barra superior comparten una caja de 32 px, alineada con el indicador de estado (#551).
- El servidor rechaza cantidades que no sean mayores que cero, fechas no válidas, símbolos de activo con caracteres raros y la salida de un activo que no existe en la cartera (#551).
- La consulta del precio de un día devuelve la fuente y `null` cuando no hay precio, en lugar de 0 (#551).

### Corregido

- La vista previa de una operación ya no escribe nada en la base de datos; antes podía registrar símbolos desconocidos (#551).
- La vista previa de una edición coincide con lo que se guarda, también al asignar destino a una retirada importada pendiente (#551).
- Una compra o venta con EUR sin precio del día ni importe ya no se guarda con coste o ingreso 0: se pide el importe (#551).
- La compra con cripto comprueba que el activo entregado existe en la cartera (#551).
- Un activo elegido en el catálogo completa el identificador de CoinGecko de un símbolo que no lo tenía, en la misma transacción que la operación (#551).
- Al editar una permuta, el saldo cuenta lo entregado por la operación original (#551).
- Si falla el guardado, el mensaje dice si se guardó algo y ofrece «Reintentar»; un depósito de EUR ya no muestra un precio del día (#551).
- El depósito y la retirada de EUR ya se pueden guardar; antes el servidor los rechazaba (#551).
- La pantalla final ya no muestra un doble signo en las pérdidas (#551).
- Importar: el aviso de error al cargar las importaciones ya no queda dentro del botón de la cabecera (#551).
- Pantalla completa de la evolución: Escape la cierra aunque esté abierto el globo de ayuda del botón (#551).

## [1.1.0] - 2026-12-02

### Añadido

- Importar: el historial de retiradas de Binance queda registrado como importación complementaria. Aparece en el historial de importaciones junto a su principal, repetir el mismo fichero no cambia nada y la cobertura de Binance avisa si faltan las retiradas o no cubren todos los retiros (#548).
- Importar: un aviso descartable en la campana indica cuándo hay retiros de Binance importados sin historial de retiradas, con enlace a Importar; desaparece al subirlo y, si se descarta, solo vuelve si sube el número de retiros sin cubrir (#659).
- Importar: la vista previa cuenta cuántas retiradas completará el lote, con dirección, red y hash, antes de confirmar (#659).

### Cambiado

- Historial: la tabla tiene anchos fijos por columna (no cambian al paginar ni filtrar), la cantidad va en su propia columna alineada a la derecha, cada día lleva su total y la fila solo muestra la hora, las compras y ventas indican el par («AAA por EUR») y se pueden elegir las columnas visibles, también desde Ajustes (#554).
- Historial: la analítica de actividad tiene un gráfico más alto (230 px) con eje visible y colores con contraste AA en ambos temas, columna resaltada con ayuda opaca al pasar, pastilla «Filtrando» con Quitar al pulsar un periodo, leyenda para mostrar y ocultar series, pastillas en lugar de textos grises y rankings con porcentaje y «Ver más» (#555).
- Historial: el detalle de una operación, rediseñado. Arriba, una cifra protagonista según el tipo (el
  resultado de una venta, «Sin efecto fiscal» en un traspaso o el coste del lote en una compra) con chips
  para lo secundario (la comisión de red, el pago de comisión en BNB), las cifras que aplican con su ayuda
  y una barra con lo que pasa con las unidades. Un mismo código visual en todo el panel: trama para lo que
  no tiene efecto fiscal, ámbar para una transmisión y azul para un lote nuevo. El flujo FIFO es un
  diagrama con los lotes a un lado, los destinos al otro y una cinta entre ellos; el cálculo fiscal, una
  cascada con el desglose por lote plegado; y la vida del lote, una tarjeta por compra original con su
  reparto entre wallets, el recorrido como línea de tiempo y los usos con su resultado. Textos más
  grandes, ayudas «?» en lugar de párrafos y panel más ancho (#556).
- Fiscal: el BNB entregado para pagar la comisión de una compra o una venta se rotula «Pago de comisión» en
  la tabla de Operaciones, con la misma nota que el detalle del Historial (su valor se suma al coste o se
  resta de lo obtenido). Las exportaciones usan los mismos tipos en castellano que la pantalla y el PDF
  explica el pago de comisión bajo la tabla de Operaciones. Las cifras no cambian (#669).

### Eliminado

- Base de datos: se retira la columna `transactions.price_eur`, que nunca tuvo datos; el precio unitario sigue en `price_per_unit` y las copias anteriores se restauran sin cambios (#557).

### Corregido

- Historial: en un traspaso cuya comisión de red paga un lote de otra wallet, la reubicación ya no aparece
  como un segundo traslado ni la comisión dos veces (#556).
- P&L diario: la etiqueta "en curso" de la vista Año y la "hoy" del calendario mensual alcanzan 4,5:1 de contraste en tema oscuro con el calor máximo en verde; antes dependía de la fecha (#654).
- Fiscal: en el PDF, el CSV y el Excel, el BNB de la comisión de una operación ya no se suma a la fila del
  activo vendido: cada activo tiene su fila, como en la pantalla. Con eso deja de fallar la exportación de un
  ejercicio en el que el BNB solo se entrega como comisión (#669).
- Historial: en el detalle, el BNB que paga la comisión al vender euros por cripto dice que su valor se suma
  al coste, como hace el cálculo, y no que se resta de lo obtenido (#669).

### Seguridad

- Importar: los historiales de retiradas se registran en una sola transacción y el nombre de los archivos importados se guarda sin rutas ni caracteres de control, con longitud máxima (#659).
- Dependencias: actualizadas a versiones corregidas `ws` (backend), `react-router-dom` (frontend) y, en la app de escritorio, `electron-builder`, `tar` y `minimatch`, junto con `cross-spawn` y las herramientas de lint, para cerrar los avisos nuevos de la auditoría (#671).

## [1.0.0] - 2026-11-26

Primera versión estable. Resume los cambios desde la 0.0.14: más de 300 PR que rehacen la interfaz y completan la parte fiscal.

### Añadido

#### Dashboard

- Paneles nuevos: últimos 7 días, metas con progreso en vivo, variación por activo, evolución con zoom y comparación con BTC o ETH, rendimiento con medidas de riesgo, P&L diario con calendario y vista anual, distribución, resumen fiscal, actividad reciente e ingresos pasivos.
- Dashboard personalizable: orden, paneles contraídos u ocultos.
- Tarjetas de resumen en vivo con su tendencia y la variación de hoy y de 24 h.

#### Portfolio

- Vistas por activo y por wallet, columnas elegibles, precio de equilibrio, antigüedad y exportación a CSV.
- Detalle de cada activo: gráfico de precio con compras y ventas, lotes explicados, reparto entre wallets, simulación «si vendo» y lista de ventas.
- Custodia en exchanges frente a wallets propias, saldos residuales y conversión de restos.
- Moneda de visualización en EUR o USD y modo privacidad, que oculta importes y cantidades.

#### Fiscal

- Menú lateral con resumen del ejercicio, operaciones, Modelo 721 y planificador.
- «Neto a declarar» con el desglose de la cuota y tramos del IRPF por ejercicio según la escala oficial.
- Pérdidas pendientes por año de origen, con su caducidad.
- Modelo 721 por custodia, con regla automática por exchange e histórico.
- Planificador de ventas de fin de año con plan guardado.
- Seguimiento de la declaración por pasos, comparando lo declarado con lo actual.
- Calendario fiscal con recordatorios y exportación a .ics.
- Exportación del ejercicio en CSV, CSV para RentaWeb, Excel y PDF.
- Avisos de recompra en los dos meses siguientes (art. 33.5 LIRPF), de permutas de staking de ETH y de pérdidas sin motivo anotado.

#### Historial

- Vistas guardadas en pestañas, con una predeterminada; filtros avanzados con el estado en la URL y buscador con sugerencias.
- Resumen de lo invertido, retirado, vendido, cobrado y pagado en comisiones, y analítica de actividad sobre lo filtrado.
- Panel de detalle con la trazabilidad FIFO y el origen de cada operación.
- Edición de operaciones importadas, con aviso y restauración del original; saldo corrido por activo.
- Exportación a CSV de todo lo filtrado y atajos de teclado.

#### Importación

- CSV de Bitvavo, además de Binance.
- Asistente por pasos con detección del exchange y varios ficheros en un mismo lote.
- Revisión de depósitos y retiradas, con reconocimiento de direcciones de red.
- Cobertura temporal por exchange, con los huecos y lo pendiente de importar.
- Filas originales de cada CSV guardadas y ajuste de la zona horaria.

#### Wallets y precios

- Comprobación del saldo on-chain en XRP Ledger, Hedera, Stellar, Bitcoin, Solana, Ethereum, Cardano y Polkadot Asset Hub, con las claves de API cifradas.
- Fuentes de precios de respaldo (CoinPaprika y OKX) y control de los activos sin precio.
- Logo para todos los activos.

#### Ajustes

- Copias de seguridad automáticas y cifradas, descarga protegida con contraseña, restauración y vuelta atrás.
- Alertas de precio y de cartera, y avisos silenciables por categoría.
- Zona horaria, página de inicio, preferencias de exportación y diseño del Dashboard.
- **Conexiones:** claves de API de Etherscan, Blockfrost, Subscan y CoinGecko (Demo o Pro) en un solo sitio, comprobadas con cada servicio y cifradas; en la aplicación de escritorio, por primera vez también la de CoinGecko. Atajos desde las direcciones de wallet a las que les falta clave.

#### Interfaz

- Tema claro y oscuro con contraste WCAG 2.2 AA y componentes comunes (tarjetas, tablas, tooltips, modales y estados vacíos).
- Esqueletos de carga, guía de estilo de textos y explicaciones «Cómo calculamos».

#### Desarrollo

- Cartera de demostración sintética con precios de mercado reales (`make demo` y `make demo-datos`), que alimenta las capturas del README.
- Prueba de humo del navegador en el CI y build de prueba de los tres instaladores.

### Cambiado

- **Docker: la clave maestra `WALLET_SYNC_ENCRYPTION_KEY` es obligatoria**, como `POSTGRES_PASSWORD`. Sin ella no se hacían copias automáticas ni se podían guardar claves de API. Al actualizar, genera una con `openssl rand -base64 32` y añádela al `.env`.
- **FIFO global por activo**, según el criterio de la AEAT: cada venta consume las unidades adquiridas primero en cualquier wallet, con su fecha de adquisición original, que se conserva en los traspasos.
- Airdrops, minería y cashback tributan en la base general; la compensación de pérdidas sigue el art. 49 LIRPF.
- Las stablecoins se declaran como moneda virtual (clave V).
- Ejercicio fiscal, cierres diarios y P&L en la zona horaria de la aplicación (por defecto, Madrid).
- Stack de Docker de producción separado del de desarrollo: nginx sirve el frontend compilado y la contraseña de la base de datos es obligatoria.
- Copia semanal de la base de datos fuera del repositorio, también en la aplicación de escritorio.
- README y documentación revisados a fondo.

### Corregido

- **Actualización desde versiones anteriores:** una base creada por las releases 0.0.x vuelve a actualizarse a la 1.0.0 sin perder datos (antes el backend no arrancaba).
- Las exportaciones fiscales (CSV, RentaWeb, Excel y PDF) y las claves de la casilla 1800 según la AEAT.
- El valor de mercado se toma en el momento de cada operación, con la zona horaria de Binance.
- Los traslados entre wallets conservan su parte de la comisión de compra y la comisión de red de los retiros de Binance va aparte.
- Duplicados al reimportar un CSV y filas repetidas dentro del mismo fichero.
- Precios en vivo con el par más líquido, detección del feed congelado y tiempo máximo en las rutas fiscales.
- Aplicación de escritorio: puertos dinámicos para el backend y la base de datos embebidos, con el precio en vivo conectado a ese puerto.

### Seguridad

- Validación con Zod en los límites de la API y mensajes de error sin detalles internos.
- Exportaciones a CSV protegidas contra la inyección de fórmulas.
- Docker endurecido: redes segmentadas, sin capacidades innecesarias y solo el frontend publicado en `127.0.0.1`.
- CORS restringido al propio origen en la aplicación de escritorio.
- Dependencias con vulnerabilidades conocidas actualizadas y auditoría en el CI.
- Avisos privados de seguridad en GitHub (ver `SECURITY.md`).

---

## [0.0.14] - 2026-06-17

### Corregido

#### Electron — icono en barra de tareas de Ubuntu (fix real esta vez)

- **El fix de la v0.0.12 no era el definitivo** — Electron/Chromium siempre reporta el `WM_CLASS` en minúsculas (`cryptofolio`, el `productName` tal cual), independientemente de `app.setName()` o de forzarlo por línea de comandos. El `.desktop` generado declaraba `StartupWMClass=CryptoFolio` (con mayúsculas) y el matching de GNOME es case-sensitive, así que nunca coincidía. Corregido declarando `StartupWMClass: 'cryptofolio'` (minúsculas, igual que lo reporta Electron) en `electron-builder.config.js`, y eliminados los intentos anteriores de forzar el `WM_CLASS` desde `main.ts` (innecesarios con este enfoque).

## [0.0.13] - 2026-06-17

### Corregido

#### CI — condición de carrera en la publicación de releases

- **`.deb` y `.exe` no aparecían en el release** — los 3 builders (Windows/macOS/Linux) intentaban crear el draft del release simultáneamente al terminar; el que llegaba tarde encontraba "release doesn't exist" y perdía su subida de artefactos. Corregido con un job `create-draft` que crea el draft antes de que los builders arranquen (`needs: create-draft`).

## [0.0.12] - 2026-06-17

### Corregido

#### Electron — icono en barra de tareas de Ubuntu (fix definitivo)

- **WM_CLASS incorrecto en X11/XWayland** — `app.setName()` no afecta al `WM_CLASS` de X11. El WM_CLASS real que reportaba Electron era `cryptofolio` (todo minúsculas), mientras el fichero `.desktop` declara `StartupWMClass=CryptoFolio`. El matching de GNOME es case-sensitive. Corregido pasando `--class=CryptoFolio` a Chromium vía `app.commandLine.appendSwitch('class', 'CryptoFolio')`.
- **Crash al arrancar en v0.0.12** — `app.setDesktopFileName()` no existe en la versión de Electron bundleada. Eliminado; el flag `--class` cubre el caso X11/XWayland que es el origen del problema.

## [0.0.11] - 2026-06-17

### Añadido

#### Portfolio — Break Even Price

- **Columna "P. medio" restaurada en la tabla de activos** — muestra el precio medio de compra de todos los lotes abiertos de cada activo (coste base total ÷ cantidad total). Es el precio al que el activo debe llegar para recuperar exactamente lo invertido. Visible en la vista expandida (no compacta), ordenable como el resto de columnas.

### Corregido

#### Electron — icono en barra de tareas de Ubuntu

- **Icono de engranaje en lugar del logo en GNOME** — en Ubuntu con GNOME, la barra de aplicaciones mostraba un icono genérico de engranaje gris en lugar del logo de CryptoFolio. Causa: Electron derivaba el `WM_CLASS` del campo `name` del `package.json` (`cryptofolio-desktop`), que no coincidía con `StartupWMClass=CryptoFolio` del fichero `.desktop`. Corregido llamando a `app.setName('CryptoFolio')` al inicio, forzando el `WM_CLASS` correcto.

#### Auto-update — diálogo y relanzamiento (v0.0.10)

- **Diálogo de actualización tapado por la splash screen** — la splash tenía `alwaysOnTop: true`; ahora se desactiva antes de mostrar el diálogo y se reactiva al cerrarlo.
- **App no se relanzaba tras instalar la actualización** — el handler `before-quit` llamaba a `event.preventDefault()` bloqueando el mecanismo de reinicio de `electron-updater`. Corregido marcando `shuttingDown = true` y esperando el cierre limpio de PostgreSQL antes de llamar a `quitAndInstall(false, true)`.
- **Race condition en publicación de releases** — con `releaseType: 'release'` la primera plataforma publicaba el release antes de que las otras subiesen sus assets, causando 404 en `latest-linux.yml`. Ahora los tres jobs de CI suben a draft y un job final `publish` convierte el draft a release solo cuando los tres han terminado.

## [0.0.9] - 2026-06-16

### Corregido

#### Motor FIFO — lotes fantasma en Binance Cross Margin

- **Phantom de USTC en Cross Margin por Margin Short Sale incompleto** — el parser suprimía las filas `Transaction Sold`, `Transaction Revenue` y `Transaction Fee` de una venta en corto, pero no suprimía la fila `Margin Loan` correspondiente. Esto dejaba un lote `MARGIN_BORROW` huérfano que el motor consumía con el primer `MARGIN_REPAY` disponible en lugar de con el SELL, inflando el lote de la compra posterior en la cantidad prestada. Corregido añadiendo `Margin Loan` a la condición de supresión cuando `vendido ≤ prestado`.

#### Motor FIFO — lotes fantasma en Binance Strategy

- **Phantom de USDT en Strategy por prioridad incorrecta de TRANSFER_INTERNAL** — `TRANSFER_INTERNAL` tenía la misma prioridad de ejecución que `BUY` (ambos en nivel 3/4). Cuando una transferencia Spot→Strategy y un BUY ocurrían en el mismo segundo, el BUY corría primero, no encontraba lotes de USDT, y creaba un lote sintético que quedaba como phantom. Se reordenaron las prioridades: `TRANSFER_INTERNAL` pasa a nivel 3 (antes de `BUY`, que pasa a nivel 4), `WITHDRAW` a nivel 5, `FEE` a nivel 6, `MARGIN_REPAY` a nivel 7.

- **Phantom de USDT en Strategy por desfase de 1 segundo en funding de Binance** — Binance Strategy ejecuta el trade a `T` y transfiere el USDT de financiación desde Spot a `T+1` segundos (mismo order ID). Como son timestamps distintos, la prioridad no resuelve el orden. El parser ahora detecta transferencias Spot→Strategy (negativas en Spot) que llegan 1–5 segundos después de un `Transaction Spend` en Strategy de la misma moneda, y normaliza el timestamp del TRANSFER al del BUY. Esto permite que `TRANSFER_INTERNAL (3)` corra antes que `BUY (4)` dentro del mismo segundo lógico.

## [0.0.8] - 2026-06-15

### Añadido

#### Gestión de activos — fuente de precio

- **Búsqueda en CoinGecko al añadir activo** — al escribir un símbolo en el diálogo "Añadir activo", si no existe ningún par en Binance la app busca automáticamente en CoinGecko. Se muestra el ID encontrado y se guarda configurado directamente como fuente CoinGecko.
- **ID de CoinGecko editable en Settings** — los activos con fuente CoinGecko muestran un nuevo campo en su panel de edición donde se puede ver, probar (verifica precio en tiempo real) y cambiar el `coingecko_id` manualmente sin tocar la base de datos. Incluye enlace directo a la búsqueda en CoinGecko.
- **Nuevos endpoints de CoinGecko**:
  - `GET /api/settings/coingecko/search?symbol=XXX` — busca el mejor ID para un símbolo y verifica que tenga precio activo (usado por el diálogo de añadir activo).
  - `GET /api/settings/coingecko/test?id=XXX` — verifica si un ID concreto devuelve precio (usado por el editor de Settings).
  - `PUT /api/settings/assets/:symbol/coingecko-id` — guarda un ID manual, lo verifica contra CoinGecko antes de persistir y recarga el mapa en memoria inmediatamente.

#### Catálogo de operaciones

- **4 nuevos tipos manuales**: `Depósito EUR`, `Depósito cripto`, `Retirada cripto`, `Retirada EUR` — completan la cobertura de movimientos fiat y cripto entre wallets/exchanges sin evento fiscal.

### Cambiado

#### Edición de transacciones

- **Botón de editar visible en todas las transacciones** — antes solo aparecía en transacciones marcadas como `manually_added`. Ahora cualquier transacción del historial es editable desde el botón de lápiz (hover). El botón de eliminar sigue reservado a las añadidas manualmente.
- **Modal de edición pre-relleno** — al editar, el asistente de operación se abre directamente en el paso de campos con los valores actuales de la transacción. El encabezado distingue entre "Nueva transacción" / "Editar transacción" / "Catalogar operación".

### Corregido

#### Portfolio — precio de activos CoinGecko

- **Precios CoinGecko borrados por el WebSocket** — cada actualización del WebSocket de Binance llamaba a `setPrices()` reemplazando todo el store, borrando los precios de CoinGecko (como ETHW) que se habían cargado vía REST al inicio. Ahora el WebSocket usa `mergePrices()` que fusiona sin destruir los precios existentes.
- **Detección de `coingecko_id` incorrecto** — la búsqueda automática guardaba el candidato con mayor market cap sin verificar que tuviera precio activo. Ahora se hace una llamada batch a `simple/price` con los primeros 5 candidatos y se guarda el primero que devuelve precio real (p. ej. para ETHW elegía `ethereum-pow-iou` correctamente en vez de un IOU sin mercado activo).

#### Importación CSV — Binance Asset Recovery / Token Swap

- **WITHDRAW fantasma por Asset Recovery forzado** — las operaciones "Asset Recovery" y "Token Swap - Distribution" negativos de Binance (activos retirados por delisting forzado) se importaban como `WITHDRAW` con `destination_pending = TRUE`, generando una notificación de alerta permanente. Al arrancar el servidor se reclasifican automáticamente como `LOST` usando el campo `operation` del CSV original.
- **Notificación de retiro pendiente demasiado amplia** — la query de notificaciones comprobaba `destination_pending = TRUE` en cualquier tipo de operación, pudiendo mostrar alertas falsas en datos corruptos. Ahora filtra estrictamente `operation_type = 'WITHDRAW'`.

#### UI — posición de modales al hacer scroll

- **Modal aparecía en mitad de la página** — la animación de entrada de página (`pageIn`) terminaba con `transform: translateY(0)` aplicado permanentemente al contenedor de rutas. Cualquier `transform` en un ancestro convierte a sus hijos `position: fixed` en relativos a ese ancestro, no al viewport. Cambiando el keyframe final a `transform: none` los modales vuelven a centrarse correctamente en el viewport independientemente del scroll.

#### Docker — hot-reload del backend

- **Los cambios en `backend/src/` no se recargaban** — el Dockerfile compilaba TypeScript a `dist/` y ejecutaba `node dist/index.js`; el volume mount reemplazaba el código fuente pero el compilado era el de la imagen original. Ahora el `docker-compose.yml` sobreescribe el comando con `ts-node-dev`, igual que el frontend usa Vite. Cualquier cambio en fuente del backend se recarga automáticamente sin reconstruir la imagen.

## [0.0.7] - 2026-06-15

### Corregido

#### PostgreSQL — arranque robusto

- **Eliminada la comprobación de grupo Administradores** — el check anterior bloqueaba a cualquier usuario miembro del grupo Administrators (la mayoría de PCs personales Windows). Se elimina esta guardia; PostgreSQL muestra su propio error si realmente se ejecuta elevado.
- **"pre-existing shared memory block"** — al cerrar la app de forma abrupta, PostgreSQL deja un `postmaster.pid` con un PID ya inexistente. Al reiniciar detectaba el bloqueo de memoria compartida y fallaba con "Error desconocido". Ahora se verifica si el PID sigue vivo; si no, se elimina el archivo obsoleto y se reintenta automáticamente.

#### Importación CSV — Binance Simple Earn

- **Simple Earn Locked Subscription / Redemption** — antes se ignoraban por completo: los activos enviados a Earn Locked nunca aparecían bloqueados y la redención no los liberaba, generando saldos fantasma. Ahora se procesan como STAKING_LOCK / STAKING_UNLOCK igual que Staking Purchase / Redemption.
- **Simple Earn Flexible Subscription / Redemption** — mismo problema. Ahora se rastrean correctamente: los activos se marcan como bloqueados al suscribir y se liberan al redimir.

#### Portfolio — presentación de saldos

- **Decimales de cantidades crypto** — `formatAmount` mostraba un máximo de 6 decimales para valores < 1, truncando activos como BTC (0,000764 en lugar de 0,00076421), SOL, ETH, USDC, etc. Ahora muestra hasta 8 decimales.
- **Saldo EUR incorrecto** — el cálculo del balance fiat contaba los gastos en EUR solo desde la fecha del primer `DEPOSIT_FIAT` en el CSV. Si ese depósito no existía o era posterior a otras compras, los pagos con EUR anteriores no se descontaban (la app mostraba 0,61 € en lugar de 0,0086 €). Ahora se contabilizan todos los flujos EUR sin restricción de fecha, y las ventas de cripto que reciben EUR también se suman correctamente al saldo.

#### Precios históricos — rendimiento

- **Deduplicación de requests en vuelo** — si varias transacciones del mismo par (símbolo + fecha) se procesaban en paralelo, cada una lanzaba su propia llamada a CoinGecko. Ahora se comparten: N llamadas concurrentes para el mismo par resultan en 1 sola request.
- **Cache "sin precio" por par** — antes, si un activo no tenía precio en CoinGecko, se marcaba el símbolo entero como sin precio para la sesión (ETHFI sin precio el 15-Mar-24 bloqueaba ETHFI en todas las fechas). Ahora el cache es por par símbolo+fecha.
- **Persistencia de "sin precio" en DB** — el resultado "sin precio disponible" se guarda como sentinel (`-1`) en `price_cache` para no volver a consultar CoinGecko en sesiones futuras.
- **Concurrencia reducida** — el import bajó de 10 a 3 peticiones en paralelo, evitando ráfagas que provocaban cascadas de 429 y esperas de 60 s.
- **Log de progreso detallado** — la pantalla de importación ahora muestra cada precio obtenido (✓) o no encontrado (—) en tiempo real, con código de color.

## [0.0.6] - 2026-06-15

### Corregido

- **Detección de Administrador en Windows** — el check anterior (`reg query HKLM\SECURITY`) solo detectaba UAC elevado; PostgreSQL bloquea a cualquier miembro del grupo Administrators aunque no tenga elevación. Ahora se usa `whoami /groups` buscando el SID `S-1-5-32-544`, que es la misma comprobación que hace PostgreSQL internamente.
- **"Error desconocido" al fallar PostgreSQL** — `embedded-postgres` lanzaba `null` en lugar de un `Error` cuando el proceso postgres fallaba al arrancar. Ahora se captura el stderr vía `onError` y se convierte a un mensaje legible. Si el stderr contiene "administrative", se muestra el mensaje de solución correcto.

## [0.0.5] - 2026-06-15

### Añadido

- **Auto-update al arrancar** — antes de levantar PostgreSQL, la app consulta GitHub Releases con timeout de 6 s. Si hay versión nueva, muestra un diálogo preguntando si actualizar ahora o más tarde. Si el usuario acepta, descarga e instala automáticamente (con progreso visible en el splash screen). Si pospone, la descarga continúa en segundo plano.
- **Banner de actualización en la UI** — si el usuario pospone la actualización, aparece una barra azul persistente en la parte superior con la versión disponible y el botón "Reiniciar y actualizar" (activo al terminar la descarga en segundo plano).
- **Comprobación periódica** — cada hora se comprueba si hay versión nueva publicada; si la hay, el banner aparece sin necesidad de reiniciar la app.

### Notas

El auto-updater solo detecta releases **publicadas** en GitHub (no drafts). Publica cada release antes de que los usuarios puedan actualizar.

## [0.0.4] - 2026-06-15

### Corregido

- **Windows — codificación WIN1252** — en sistemas Windows con locale regional, PostgreSQL se inicializaba con WIN1252 en lugar de UTF-8, lo que hacía fallar cualquier insert con caracteres como `→`, `—` o tildes en campos de texto. Los clústeres nuevos se crean ahora con `--encoding=UTF8 --locale=C`. Los clústeres existentes con codificación incorrecta se re-inicializan automáticamente al arrancar (los datos se pierden pero pueden re-importarse desde los CSV originales)

## [0.0.3] - 2026-06-15

### Añadido

- **Splash screen** — pantalla de carga animada mientras arrancan PostgreSQL y el backend

### Corregido

- **Windows — "Ejecutar como administrador"** — PostgreSQL rechaza arrancar con privilegios elevados; ahora se detecta antes del arranque y se muestra un mensaje claro indicando que hay que abrir la app sin permisos de administrador
- **Crash al mostrar error de arranque** — si el error lanzado por embedded-postgres no era una instancia de `Error`, el diálogo de fallo fallaba a su vez con `UnhandledPromiseRejection`; corregido con manejo defensivo del tipo de error

## [0.0.2] - 2026-06-15

### Corregido

#### Importación

- **BETH sin precio** — BETH (Binance staked ETH, retirado en 2023) ahora resuelve su precio usando ETH directamente (ratio 1:1), evitando llamadas fallidas a Binance y CoinGecko que bloqueaban el import durante minutos por rate-limit
- Añadidos aliases de precio para tokens 1:1: `BETH→ETH`, `WETH→ETH`, `WBTC→BTC`, `BTCB→BTC`
- **Rate limit 429 de CoinGecko** — si CoinGecko no devuelve datos históricos para un símbolo, las fechas restantes de ese símbolo se saltan en la misma sesión, evitando la cascada de llamadas que agotaban el límite de peticiones
- **Caché de precio cero** — los precios no encontrados ya no se persisten como `0` en la base de datos; cada importación futura reintentará la consulta correctamente

#### UI de importación

- **Consola siempre visible** — el log de progreso se muestra en tiempo real durante toda la importación, no solo al finalizar
- **Auto-scroll del log** — la consola se desplaza automáticamente al último mensaje recibido
- **Barra de progreso real en fase de precios** — la barra de "Precios hist." muestra el porcentaje real (`N/total`) en lugar de un indicador estático al 50%

## [0.0.1] - 2026-06-14

> **Alpha** — versión funcional en pruebas. No recomendada para uso en producción sin supervisión.

### Añadido

#### Aplicación de escritorio (Electron)

- App nativa para **Windows** (NSIS installer), **macOS** (DMG universal) y **Linux** (deb)
- PostgreSQL embebido: la base de datos se gestiona automáticamente, sin configuración
- Backend Express arranca en segundo plano escuchando solo en `127.0.0.1` (no expuesto a la red)
- Auto-updater: notifica y aplica actualizaciones desde GitHub Releases
- Runner de migraciones automático al arrancar en modo standalone
- CI/CD con GitHub Actions: build matrix en Ubuntu, macOS y Windows en cada tag `vX.Y.Z`

#### Importación de operaciones Binance

- Soporte completo para **19 tipos de operación** de Binance CSV (Spot, Funding, Earn, Strategy)
- `BUY / SELL` — operaciones de compra/venta spot y swaps cripto↔cripto
- `STAKING_REWARD` — recompensas de staking (ETH Staking, Simple Earn Locked Rewards)
- `LENDING_INTEREST / LENDING_INTEREST_LOCKED` — intereses de Simple Earn Flexible/Locked
- `AIRDROP` — airdrops, cashback, Token Swap Distribution, Launchpool claim/distribution
- `CASHBACK` — reembolsos y referidos
- `STAKING_LOCK / STAKING_UNLOCK` — bloqueo y desbloqueo de activos en staking
- `LAUNCHPOOL_LOCK / LAUNCHPOOL_UNLOCK` — ciclos de participación en launchpool
- `TRANSFER_INTERNAL` — transferencias entre cuentas Spot↔Strategy, grid bots multi-activo
- `DEPOSIT_FIAT / WITHDRAW_FIAT` — movimientos fiat en EUR
- `DEPOSIT_CRYPTO / WITHDRAW` — movimientos cripto con coste personalizable
- `FEE_EXCHANGE` — comisiones de trading pagadas en BNB (Strategy Fee Rebate)
- Cuenta **Strategy** (grid trading bots): soportada con todos sus tipos de operación

#### Portfolio y fiscalidad

- Cálculo FIFO conforme a la normativa española (IRPF)
- Exportación de informe fiscal PDF para la declaración de la renta
- Valoración de activos con precios históricos de CoinGecko
- Historial de operaciones con coste en activo origen para swaps cripto↔cripto

#### Seguridad

- Validación de magic bytes en subida de ficheros CSV (bloquea EXE/ELF/PDF/ZIP/JPEG/PNG)
- Validación de esquema en parámetros JSON para prevenir prototype pollution
- `parseYear()` con rango 2009–2100 en rutas fiscales
- `validateSymbol()` con regex `/^[A-Z0-9]{1,20}$/` en rutas de settings
- CSP restrictivo: `connect-src` limitado a la API de Binance y CoinGecko exactamente
- Frontend Docker: proceso Vite no corre como root (`USER node`)
- Electron: `contextIsolation`, `sandbox`, sin `nodeIntegration`, navegación externa bloqueada

---

## Cómo añadir una entrada

Cada PR crea su fragmento `changelog.d/<N>.md` (formato en `changelog.d/README.md`), con las
subsecciones **Añadido**, **Cambiado**, **Obsoleto**, **Eliminado**, **Corregido** o **Seguridad**.
No se edita este fichero a mano. Al cerrar la release, `/cerrar-epica` ejecuta
`node scripts/changelog/juntar.mjs <version> <fecha>`, que añade la sección `## [X.Y.Z] - YYYY-MM-DD`
encima de la anterior y actualiza los enlaces del pie; después se borran los fragmentos con `git rm`.

[Unreleased]: https://github.com/SrMeirins/CryptoFolio/compare/v1.2.0...HEAD
[1.2.0]: https://github.com/SrMeirins/CryptoFolio/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/SrMeirins/CryptoFolio/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/SrMeirins/CryptoFolio/compare/v0.0.14...v1.0.0
[0.0.2]: https://github.com/SrMeirins/CryptoFolio/compare/v0.0.1...v0.0.2
[0.0.1]: https://github.com/SrMeirins/CryptoFolio/releases/tag/v0.0.1
