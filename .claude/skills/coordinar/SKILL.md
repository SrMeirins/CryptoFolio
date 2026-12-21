---
name: coordinar
description: Coordina el backlog de CryptoFolio en paralelo. Mantiene hasta dos workers de Orca, cada uno en su worktree, implementando issues hasta la PR en borrador, lanza la fila de revisión de cada PR (lógica, seguridad, QA y diseño) en su worktree y prepara la revisión del autor en el checkout principal. Úsala al invocar /coordinar o cuando el autor pida avanzar varias issues a la vez.
---

# /coordinar

Sesión coordinadora del flujo descrito en [docs/desarrollo/flujo-backlog.md](../../../docs/desarrollo/flujo-backlog.md), secciones «Paralelismo y consumo de tokens» y «Fila de revisión». El trabajo de cada issue lo hace la skill [/issue](../issue/SKILL.md) en modo worker, y la revisión de cada rol la skill [/revisar](../revisar/SKILL.md); esta skill solo reparte, espera, consolida y prepara la revisión del autor.

## Reglas de ahorro

- No leas código ni diffs: recibe del worker su resumen de 5 líneas como máximo y la URL de la PR, y de cada revisor su lista de hallazgos.
- No consultes a los workers en bucle. Tras lanzarlos, termina el turno: Orca te despierta con su `worker_done` o con una pregunta.
- Carga la guía de Orca una sola vez por sesión: `$ORCA_CLI_COMMAND skills get orchestration` (en Linux fuera de Orca, `orca-ide`; nunca `orca` a secas). En adelante, `ORCA` es ese ejecutable.

## 1. Estado

1. Issues en curso: `gh pr list --state open --json number,title,headRefName,isDraft` y `ORCA orchestration worker-list --environment local`.
2. Siguientes candidatas, por el orden de la tabla «Hoja de ruta» de la especificación, consultando sus etiquetas y su cuerpo: `gh issue view <N> --json labels,body`.

## 2. Elegir hasta dos issues

Hay hueco si hay menos de dos implementadores activos y menos de dos PR en borrador por delante de la que revisa el autor. Los revisores de la fila no cuentan en ese límite. Una candidata es compatible si cumple todo esto:

- Es de otra épica que las issues en curso, o de la misma épica sin tocar los mismos ficheros. En Ajustes #486, el orden es estricto.
- No prevé una migración mientras otra issue en curso prevea otra.
- No depende de una issue sin fusionar.

Si dudas de una dependencia, pregunta al autor con el mecanismo interactivo antes de lanzarla.

**Modelo del worker:** `claude-sonnet-5-5`. Usa `claude-opus-5-5` solo si su cuerpo prevé una migración o si cambia el cálculo FIFO o fiscal; las etiquetas `area/fiscal` o `area/fifo` no bastan si solo cambian textos o interfaz. Para tareas mecánicas (rebase sin conflictos, ejecutar la e2e o una suite, comprobaciones con Playwright en la demo) usa `claude-haiku-5-5`, como worker o como subagente.

## 3. Lanzar

Escribe la especificación de cada worker en un fichero del scratchpad (`spec-<N>.md`) con tu herramienta de ficheros, sin heredocs, y con estas tres líneas:

```text
Ejecuta la skill /issue <N> en modo worker (repositorio CryptoFolio).
Entregable: primero, PR en borrador y worker_done con el stack levantado para la fila de revisión; después, con los hallazgos, PR con la sección «Revisiones», la e2e completa en tu stack demo y tu stack bajado.
Devuelve en cada worker_done solo el resumen de /issue.
```

Lanza las dos desde un único comando de shell, como indica `references/parallel-start.md` de la guía:

```text
ORCA orchestration worker-start --environment local --spec-file <spec-N.md> --task-title "Issue #<N>" --worktree new-child --name issue-<N> --base-branch main --agent claude --model <modelo>
```

Si `worker-start` falla, no lo repitas: sigue lo que imprime y `references/recovery-and-cleanup.md`. Después, termina el turno.

## 4. Al despertar

- **Pregunta del worker:** respóndela con `ORCA orchestration reply` solo si la respuesta sale de la issue o de la especificación. Si no, pregunta al autor.
- **Primer `worker_done` del implementador («lista para la fila de revisión»):** lanza la fila (sección 4 bis). Si ya hay otra fila en curso, encola esta: solo una fila a la vez.
- **`worker_done` de un revisor:** guarda sus hallazgos. Cuando hayan terminado todos los roles de la fila, envía al implementador un único mensaje con todos, agrupados por rol, con `ORCA orchestration send --to dispatch:<id del implementador>`, y lanza la siguiente fila encolada.
- **Segundo `worker_done` del implementador:** comprueba que el cuerpo de la PR tiene la sección «Revisiones» con los cuatro roles (o «No aplica» en seguridad o diseño) y la e2e completa (`gh pr view <N> --json body`); si falta, devuélvesela con `send`. Si corrigió un hallazgo crítico o alto, relanza solo ese rol y reenvíale el resultado. Después anota la PR y su resumen. El implementador sigue abierto hasta el merge, para recibir los cambios que pida el autor. Si no hay ninguna revisión del autor en curso, prepara esta.
- **Escalado o fallo:** sigue la guía de Orca y avisa al autor con el motivo.

## 4 bis. Lanzar la fila de revisión

Un worker por rol en el worktree del implementador, que tiene la rama de la PR y el stack levantado. El rol `diseno` solo se lanza si la PR toca la interfaz (`gh pr diff <PR> --name-only` con ficheros en `frontend/src/`); si no, anótalo como «No aplica».

Especificación de cada revisor (`spec-<N>-<rol>.md`, con tu herramienta de ficheros):

```text
Ejecuta la skill /revisar <N> <rol> (repositorio CryptoFolio), en este worktree y en modo solo lectura.
Devuelve en worker_done solo el resultado de /revisar.
```

Lanza todos los roles desde un único comando de shell:

```text
ORCA orchestration worker-start --environment local --spec-file <spec-N-rol.md> --task-title "Revisión #<N> <rol>" --worktree branch:<rama de la PR> --agent claude --model <modelo>
```

**Modelo del revisor:** `logica` con `claude-opus-5-5` si trae migración o cambia el cálculo FIFO o fiscal, y `claude-sonnet-5-5` si no; `seguridad` con `claude-sonnet-5-5`; `qa` y `diseno` con `claude-haiku-5-5`. Lanza `seguridad` solo si el diff toca rutas, entradas, autenticación, datos personales o dependencias, y `diseno` solo si toca `frontend/src/`; si no, anota «No aplica» sin lanzar el worker.

Los revisores se cierran solos al terminar. Si alguno queda en la lista de workers, libéralo con `worker-release`; su worktree es el del implementador y no se quita.

## 5. Preparar la revisión in situ (checkout principal)

Las revisiones van de una en una, en el checkout principal, contra el stack del autor con sus datos reales.

1. `git status` limpio, y después `git fetch` y `git switch <rama de la PR>`. Si falla porque el worktree del worker aún tiene la rama, pídele `git switch --detach` con `send`.
2. Si la PR trae una migración, ejecuta `make backup` antes de nada. Si cambió dependencias o configuración de build, `make rebuild`.
3. Abre la app en el navegador de Orca en la pantalla afectada (URL con `make urls`). **Mientras la app use los datos reales del autor, no leas el contenido de la página ni hagas capturas: solo navega hasta la pantalla.**
4. Entrega al autor el resumen del worker y el enlace de la PR, y espera su revisión.
5. Los cambios que pida se envían a ese worker con `ORCA orchestration send --to dispatch:<id>`. Si el worker ya cerró, se aplican en esta sesión con `/issue <N>`, que retoma la rama.
6. El merge sigue la fase 5 de `/issue`: la e2e completa ya la pasó el worker en su stack demo, así que aquí solo se vigila el CI, salvo que la revisión o un rebase cambien código (entonces se repite en el stack de `make demo`, nunca en el del autor). Después, doble confirmación.
7. Después del merge, vuelve a `main` y ejecuta `make rebuild`.
8. Limpieza en Orca: el menú solo muestra lo que está en ejecución. Libera el worker (`ORCA orchestration worker-release --dispatch <id>`) y, si su worktree no tiene cambios, contenedores `cf-wt-<N>` ni volúmenes, quítalo con `ORCA worktree rm --worktree path:<ruta>`. Lo mismo al abandonar una issue. No toques workers ni worktrees de otros proyectos. Si queda hueco, vuelve al paso 1.

## Prohibido

- Lanzar más de dos implementadores a la vez, más de una fila de revisión a la vez o arrancar un stack de worktree sin `CRYPTOFOLIO_PROJECT`.
- Que un revisor edite, haga commit, levante o baje el stack, o que el implementador toque el worktree mientras su fila revisa.
- Que un worker ejecute `make dev-clean`, `make nuke` o `make demo`, regenere su `.env.dev` o abra el navegador del sistema (su receta usa `make dev NO_OPEN=1`).
- Ejecutar la e2e contra el stack del autor.
- Fusionar, subir etiquetas o borrar nada sin la doble confirmación del autor.
- Llevar datos reales del autor a un worktree, una PR, una captura o un log.
