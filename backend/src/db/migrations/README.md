# migrations/

Migraciones SQL aplicadas, en orden, por `run-migrations.ts` sobre bases de
datos **ya desplegadas** (standalone/Electron — en Docker el schema se aplica
vía `docker-entrypoint-initdb.d`). No confundir con `schema.sql`, que define
el estado completo para instalaciones nuevas.

## Historial pre-lanzamiento squasheado

Las migraciones `002` a `024` (desde el enum `operation_type` inicial hasta
hacer explícito `ON DELETE RESTRICT` en las FK restantes) se integraron por
completo en `schema.sql` y se eliminaron de este directorio: en el momento de
hacerlo no existía ninguna instancia externa real (beta tester, despliegue
Docker fuera del entorno de desarrollo) cuya base de datos dependiera de
aplicarlas — los tags/releases hasta ese punto fueron pruebas internas.
Verificado exhaustivamente antes de borrarlas: cada cambio estructural y de
datos de las 23 migraciones ya estaba reflejado en `schema.sql` (incluidas
correcciones de datos como el mapeo de LUNC o los `contract_address` de
Solana, ya horneadas en los `INSERT` semilla).

El historial completo de cada migración sigue disponible en `git log` /
`git show` sobre este directorio — nada se pierde, solo deja de ser necesario
para instalaciones nuevas.

**Corrección (versión 1.0):** sí existían instalaciones que dependían de ellas,
las de las releases públicas v0.0.1 a v0.0.14, que no podían actualizarse. Las
migraciones 002-024 vuelven como puente en [`legado/`](legado/README.md), y
`run-migrations.ts` las aplica solo a bases anteriores al squash.

## Convención para migraciones futuras

A partir de aquí, cualquier cambio de esquema sobre una base de datos ya
desplegada con datos reales empieza de nuevo en `001_descripcion.sql`
(formato `NNN_descripcion.sql`, validado por `run-migrations.ts`) — **y debe
reflejarse también en `schema.sql`** para que las instalaciones nuevas no
dependan de reproducir el historial de migraciones.

## Reversión

Cada migración `NNN_descripcion.sql` tiene su script de reversión en
`down/NNN_descripcion.sql`. El runner no lee ese subdirectorio: la reversión
se aplica a mano y se cubre con un test (p. ej.
`src/db/migrationPriceCloseMadrid.test.ts`).

Un script de reversión deshace el esquema, no siempre los datos, y el código
de la versión que trajo la migración suele depender de ella. La reversión real
de una actualización es la copia previa a migrar (ver abajo) junto con la
versión anterior de la app; el `down` solo vale volviendo también al código
anterior. Por ejemplo, `down/040_deposito_externo.sql` quita la marca de
depósito externo (#721), y desde entonces el código la necesita.

## Actualizar la app de escritorio

En la app de escritorio (`ELECTRON_MODE=true`), `runMigrations` mira antes de
aplicar nada qué falta por migrar (#729):

- Si la base ya tiene datos y hay migraciones pendientes, hace una copia cifrada
  en la carpeta de copias (`copiaPreviaMigracion.ts`). Las tablas que aún no
  existan en esa base se dan por vacías. Si la copia falla, no se migra y el
  arranque se detiene con el motivo.
  - Se hace siempre, aunque las copias automáticas estén desactivadas en Ajustes:
    protege la actualización.
  - Lleva nombre propio (`cryptofolio-previa-AAAAMMDD-HHMMSS-<huella>.json`): no
    cuenta en el límite de las automáticas ni las rota, y no aparece en su lista.
    Se conservan solo las 3 más recientes, y si la base no ha cambiado desde la
    última (la huella es un HMAC con la clave del equipo) se reutiliza, de modo que
    una migración que falla en cada arranque no llena la carpeta.
  - No confundir con la copia previa a importar (`copiaPrevia.ts`, #550).
  - Sin carpeta o sin clave de copias se avisa en el log y se migra sin copia,
    porque nunca se guarda una copia en claro. En la app de escritorio no ocurre:
    Electron siempre fija `AUTO_BACKUP_DIR` (`electron/src/main.ts`) y la clave
    (`electron/src/secrets-manager.ts`).
- Si la base tiene migraciones que esta versión no trae (se abrió antes con una
  versión más nueva), el arranque se bloquea sin tocar nada. El backend sale con
  los códigos 20 (esquema más nuevo) o 21 (copia previa fallida) y Electron enseña
  el mensaje tal cual en el diálogo de error.
- Sin migraciones pendientes, o en una base recién creada, no hay copia adicional.

En Docker no se aplica ninguna de las dos cosas: el despliegue gestiona sus copias.
