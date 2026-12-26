# Integración continua

Los workflows están en `.github/workflows/`. Reglas que vigila `scripts/ci/workflows.test.mjs`:

- Todo job con runner propio lleva `timeout-minutes` (de 1 a 60): 15 para lint y tests, 45 para e2e y builds de release. Los jobs que solo invocan un workflow reutilizable no lo admiten; el límite lo llevan los jobs del reutilizable.
- Toda acción externa va fijada por SHA de 40 caracteres, con la versión exacta en un comentario (`# v7.0.1`). Las imágenes de contenedor van fijadas por `@sha256`.
- Cada workflow no reutilizable declara `permissions:`; `contents: write` solo en los jobs de `release.yml` que tocan el Release (`create-draft`, `build` y `publish`).

## Actualizar una acción fijada por SHA

Dependabot (`github-actions`, solo avisos de seguridad) abre la PR cuando hay un aviso. Para subir una versión a mano:

1. Busca la versión nueva: `gh api repos/<propietario>/<acción>/releases/latest --jq .tag_name`.
2. Resuelve su commit: `gh api repos/<propietario>/<acción>/commits/<etiqueta> --jq .sha`.
3. Sustituye el SHA en todos los usos (`grep -rn '<acción>@' .github/workflows`) y actualiza el comentario de versión.
4. Ejecuta `node --test scripts/ci/workflows.test.mjs`.
