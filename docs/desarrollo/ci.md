# Integración continua

Los workflows están en `.github/workflows/`. Reglas que vigila `scripts/ci/workflows.test.mjs`:

- Todo job con runner propio lleva `timeout-minutes` (de 1 a 60): 15 para lint y tests, 45 para e2e y builds de release. Los jobs que solo invocan un workflow reutilizable no lo admiten; el límite lo llevan los jobs del reutilizable.
- Toda acción externa va fijada por SHA de 40 caracteres, con la versión exacta en un comentario (`# v7.0.1`). Las imágenes de contenedor van fijadas por `@sha256`.
- Cada workflow no reutilizable declara `permissions:`; `contents: write` solo en los jobs de `release.yml` que tocan el Release (`create-draft`, `build` y `publish`).

## Release

Antes de crear el borrador, `release.yml` ejecuta lint, los tests de backend y electron, y el job `verify-tag`: el commit del tag debe ser ancestro de `origin/main`, y la versión del tag (`vX.Y.Z`) debe tener su sección `## [X.Y.Z]` en `CHANGELOG.md` y coincidir con `electron/package.json` (lo que deja `/cerrar-epica`). Si algo falla, no se empaqueta nada. El `git fetch origin main` de `verify-tag` va sin credenciales (checkout con `persist-credentials: false`) y solo funciona mientras el repositorio sea público; si pasa a privado, hay que darle un token de solo lectura a ese paso.

Todos los `actions/checkout` llevan `persist-credentials: false`, para que el `GITHUB_TOKEN` no quede en `.git/config` al alcance de los scripts de `npm ci`. `GH_TOKEN` solo se define en los pasos que lo necesitan (`create-draft`, el empaquetado de `_build.yml`, y en `publish` el paso de sumas y el de publicar), nunca en los de instalación, ni a nivel de workflow o de job.

Sumas: cada job de build calcula la SHA-256 de sus instaladores con `scripts/ci/sha256sums.mjs generar` justo después de empaquetar y la sube como artefacto `sumas-<plataforma>`. El job `publish` descarga el borrador, comprueba que cada fichero coincide con la suma de su build (y que no sobra ni falta ninguno), que hay un instalador por plataforma (`.exe`, `.dmg` o `.zip`, `.deb`) y `latest.yml` y `latest-mac.yml`, y solo entonces genera `SHA256SUMS`, lo valida con `sha256sum -c` y lo sube. `latest-linux.yml` no se exige (no verificado que se genere). Para verificar una descarga: `sha256sum -c SHA256SUMS --ignore-missing`. `SHA256SUMS` no está firmado: protege contra descargas corruptas y contra cambios del borrador tras el build, no contra quien controle el repositorio.

Protección contra un tag en otra rama: un tag sobre una rama que modifique `release.yml` ejecutaría esa versión del workflow, y `verify-tag` no puede impedirlo porque lo habría editado. La defensa real es una regla de etiquetas `v*` en la configuración del repositorio de GitHub (Settings, Rules, Rulesets, objetivo Tag, patrón `v*`) que restrinja quién puede crearlas. Es configuración del repositorio, no se gestiona desde el código.

`electron/.npmrc` fija `legacy-peer-deps=true`, así que CI y release usan el mismo `npm ci` sin banderas; el fichero explica por qué y cuándo revisarlo.

## Actualizar una acción fijada por SHA

Dependabot (`github-actions`, solo avisos de seguridad) abre la PR cuando hay un aviso. Para subir una versión a mano:

1. Busca la versión nueva: `gh api repos/<propietario>/<acción>/releases/latest --jq .tag_name`.
2. Resuelve su commit: `gh api repos/<propietario>/<acción>/commits/<etiqueta> --jq .sha`.
3. Sustituye el SHA en todos los usos (`grep -rn '<acción>@' .github/workflows`) y actualiza el comentario de versión.
4. Ejecuta `node --test scripts/ci/workflows.test.mjs`.

## Duración del build de release

El límite de 45 min de `_build.yml` es una estimación. En el primer tag tras este cambio, comprueba la duración real de cada build (Windows, macOS y Linux) en la ejecución de Release y, si alguno se acerca, súbelo a 60 (el máximo que admite el test).
