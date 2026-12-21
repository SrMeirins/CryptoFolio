---
name: revisar
description: Revisa la PR en borrador de una issue de CryptoFolio desde un único rol (logica, seguridad, qa o diseno) y devuelve los hallazgos sin tocar el código. Úsala con `/revisar <N> <rol>`, como worker de la fila de revisión que lanza `/coordinar`, o como subagente de `/issue` cuando no hay coordinador.
---

# /revisar

Especificación: `docs/desarrollo/flujo-backlog.md`, sección «Fila de revisión». Cada rol es un revisor independiente: no implementa, no corrige y no habla con los demás revisores.

## Reglas fijas

- **Solo lectura.** Prohibido editar ficheros, hacer commit o push, cambiar de rama, comentar en la PR o en la issue, y ejecutar `make`, `docker` o `npm ci`. El stack lo levanta y lo baja el implementador.
- **Nunca datos reales.** Se revisa contra el stack del worktree, que tiene la cartera de demostración. Si ese stack no responde, no uses otro: para y devuelve «stack no disponible». Nunca el stack principal ni `make demo`.
- Sin e2e completa: la ejecuta el implementador. Solo specs sueltos con `--workers=1` si el rol lo necesita.
- Textos en castellano, sin emojis, flechas ni raya larga.

## Preparación (todos los roles)

1. Lee la issue y sus criterios de aceptación: `gh issue view <N> --json title,body,labels`.
2. Localiza la PR: `gh pr list --search "<N>" --state open --json number,headRefName,url`. Comprueba que el worktree está en esa rama (`git branch --show-current`).
3. El diff: `git fetch origin main && git diff origin/main...HEAD`.
4. Si el rol usa la app, toma los puertos del `.env.dev` del worktree (`FRONTEND_HOST_PORT` y `BACKEND_HOST_PORT`), solo para leerlos.

## Roles

### logica: lógica de negocio y funcionalidad

- Skill `code-review-and-quality` sobre el diff.
- Contrasta cada criterio de aceptación con el código y con los tests: un criterio sin test que lo pruebe es un hallazgo.
- En `area/fifo` o `area/fiscal`: casos límite del motor (cantidades a cero, comisiones en otro activo, déficit de lotes, orden de operaciones del mismo instante) y coherencia con `docs/` de criterios fiscales.
- Con migración: reversible, sin cambios de datos no previstos y con su test de subida y bajada.

### seguridad: seguridad y privacidad

- Solo si el diff toca rutas, entradas, autenticación, datos personales o dependencias. Si no, devuelve «No aplica: sin superficie de seguridad» y termina.
- Skill `security-review` sobre la rama.
- Además: validación con esquema en cada límite nuevo, consultas parametrizadas, permisos por endpoint, datos personales o financieros en logs, errores o respuestas, y secretos en el diff (`git diff origin/main...HEAD | grep -nE 'password=|api_key=|secret=|token=|BEGIN.*PRIVATE KEY|@gmail|/home/'`).

### qa: QA funcional

- Recorre cada criterio de aceptación, uno a uno, contra el stack del worktree: con Playwright (navegador de Orca, skill `orca-cli`, o un script en el scratchpad) si tiene interfaz; con llamadas a la API o los comandos y scripts que cambian si no la tiene.
- Prueba también el camino de error principal y un caso límite por criterio.
- Ejecuta los specs e2e afectados por el diff: `BACKEND_PROXY_HOST=127.0.0.1:<BACKEND_HOST_PORT> E2E_PORT=<4300 + N de la issue> npx playwright test e2e/<fichero>.spec.ts --workers=1`, desde `frontend/`. El `E2E_PORT` es distinto del del implementador para no compartir su Vite.

### diseno: diseño y UX/UI

- Solo si el diff toca la interfaz (`frontend/src/` con componentes, estilos o textos). Si no, devuelve «No aplica: sin cambios de interfaz» y termina.
- Skill `web-design-guidelines` sobre los ficheros de interfaz del diff.
- Recorre las pantallas afectadas en el stack del worktree, en tema claro y oscuro y a 390 px de ancho: coherencia con el resto de la app, estados vacío, de carga y de error, foco visible, uso solo con teclado y contraste (WCAG 2.2 AA).
- Textos conforme a `docs/guia-estilo-textos.md`.
- Las capturas que hagas son solo de la cartera de demostración y se quedan en el scratchpad: no van a la PR.

## Resultado

Devuelve en `worker_done` (o como respuesta del subagente) solo esto:

```text
Rol: <rol> | PR #<número> | Veredicto: aprobada / con hallazgos / no aplica
1. [crítico|alto|medio|bajo] <fichero>:<línea> <hallazgo>. Escenario: <entrada o estado> da <resultado incorrecto>. Propuesta: <arreglo>.
2. ...
Verificado sin hallazgos: <lista corta de lo comprobado>.
```

Cada hallazgo, comprobado contra el código o la ejecución, nunca supuesto. Si algo no se pudo verificar, dilo como «no verificado».
