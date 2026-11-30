#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# dev-env.sh — genera/actualiza el fichero de entorno de desarrollo (.env.dev)
#
# Qué hace:
#   • Crea un .env.dev (gitignoreado) con secretos ALEATORIOS por proyecto y los
#     puertos host LIBRES auto-detectados, para que `make dev` arranque sin
#     configurar nada y sin colisionar con otras apps.
#   • Idempotente: si .env.dev ya existe y no se pasa --fresh, lo REUSA (así los
#     puertos y credenciales son estables entre reinicios y no descuadran con el
#     volumen de Postgres ya creado).
#   • --fresh: regenera secretos y puertos (lo usa `make dev-clean` tras liberar
#     los volúmenes y puertos con `down -v`).
#   • Si existe un .env del usuario, reaprovecha sus valores NO placeholder
#     (p. ej. COINGECKO_API_KEY, las API keys on-chain, POSTGRES_PASSWORD y,
#     si ya la tiene, WALLET_SYNC_ENCRYPTION_KEY — así no se cifra con una
#     clave distinta en cada stack).
#   • Varios worktrees a la vez: toma un bloqueo con flock mientras elige los
#     puertos y escribe el fichero, y no repite los puertos ya reservados en
#     los .env.dev y .env.demo de los demás worktrees del repositorio, aunque
#     su stack esté parado.
#
# Uso: scripts/dev-env.sh [--fresh]
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
# Variables opcionales (las usa `make demo`, ver scripts/demo/): otro fichero
# de entorno, otro proyecto de Docker (otros volúmenes) y otra carpeta de copias.
ENV_DEV="${CRYPTOFOLIO_ENV_FILE:-$ROOT/.env.dev}"
PROJECT_NAME="${CRYPTOFOLIO_PROJECT:-cryptofolio}"
BACKUP_DIR_OVERRIDE="${CRYPTOFOLIO_BACKUP_DIR:-}"
ENV_USER="$ROOT/.env"
# Bloqueo compartido por todos los worktrees del usuario (fuera del repo). Sin
# XDG_RUNTIME_DIR, el nombre lleva el UID para no compartirlo en /tmp con otros.
ENV_LOCK="${CRYPTOFOLIO_ENV_LOCK:-${XDG_RUNTIME_DIR:-/tmp}/cryptofolio-env-$(id -u).lock}"

FRESH=0
[[ "${1:-}" == "--fresh" ]] && FRESH=1

# Bases de puertos en rango poco transitado (evita 3000/3001/5173/5432/8080/5050)
BASE_FRONTEND=45173
BASE_FRONTEND_PROD=45180
BASE_BACKEND=43001
BASE_PG=45432
BASE_PGADMIN=45050

# ── Helpers ───────────────────────────────────────────────────────────────────
log() { printf '  \033[36m·\033[0m %s\n' "$*"; }

# Lee el valor de una clave desde un fichero KEY=VALUE.
# Descarta comentarios inline (' #...'), recorta espacios y quita comillas envolventes.
read_key() { # read_key <fichero> <clave>
  [[ -f "$1" ]] || return 0
  local line
  line="$(sed -n -E "s/^[[:space:]]*${2}[[:space:]]*=[[:space:]]*(.*)\$/\1/p" "$1" | tail -n1)"
  printf '%s' "$line" | sed -E \
    -e 's/[[:space:]]+#.*$//' \
    -e 's/^[[:space:]]+//' \
    -e 's/[[:space:]]+$//' \
    -e 's/^"+//' \
    -e 's/\"+$//' \
    -e "s/^'+//" \
    -e "s/'+\$//"
}

# ¿Puerto TCP ocupado en loopback? (cualquier estado: listen o TIME_WAIT)
port_busy() { # port_busy <puerto>
  ss -Htan "( sport = :${1} )" 2>/dev/null | grep -q .
}

# Puertos ya asignados EN ESTA MISMA ejecución — port_busy solo ve el estado
# real del sistema, así que dos bases con ventanas de escaneo solapadas
# (p. ej. PGADMIN 45050-45350 y FRONTEND 45173-45473) podían devolver el
# MISMO puerto si estaba libre a nivel de SO pero ya elegido para otro
# servicio unas líneas antes — bug real, no solo teórico, en una máquina con
# tantos puertos ocupados por otros proyectos como esta.
#
# IMPORTANTE: se asigna con `printf -v` a la variable destino, nunca con
# `VAR="$(pick_free_port ...)"` — la sustitución de comandos ejecuta la
# función en una subshell, así que cualquier cambio a ASSIGNED_PORTS se
# perdería al salir de ella y esta protección no serviría de nada.
ASSIGNED_PORTS=" "

# Primera capa de puertos libres desde una base (escanea hacia arriba).
# Escribe el resultado en la variable cuyo NOMBRE se pasa como 2º argumento.
pick_free_port() { # pick_free_port <base> <nombre_variable_destino>
  local p="$1" tries=0
  while port_busy "$p" || [[ "$ASSIGNED_PORTS" == *" $p "* ]]; do
    p=$((p + 1)); tries=$((tries + 1))
    if (( tries > 300 )); then
      echo "No se encontró un puerto libre cerca de $1" >&2; return 1
    fi
  done
  ASSIGNED_PORTS+="$p "
  printf -v "$2" '%s' "$p"
}

# Puertos reservados en los ficheros de entorno de los demás worktrees del
# repositorio (incluido el checkout principal). port_busy no los ve si ese
# stack está parado o aún no ha arrancado, y dos `make env` seguidos o a la
# vez elegían los mismos puertos. Se excluye el propio fichero: con --fresh
# sus puertos se pueden reutilizar.
reserve_worktree_ports() {
  local wt f
  while IFS= read -r wt; do
    for f in "$wt/.env.dev" "$wt/.env.demo"; do
      [[ -f "$f" && "$f" -ef "$ENV_DEV" ]] && continue
      [[ -f "$f" ]] || continue
      while IFS= read -r p; do
        [[ "$p" =~ ^[0-9]+$ ]] && ASSIGNED_PORTS+="$((10#$p)) "
      done < <(sed -n -E 's/^[[:space:]]*[A-Z_]+_HOST_PORT[[:space:]]*=[[:space:]]*([0-9]+).*$/\1/p' "$f")
    done
  done < <(git -C "$ROOT" worktree list --porcelain 2>/dev/null | sed -n 's/^worktree //p')
}

# Secreto hex aleatorio (openssl)
rand_hex() { openssl rand -hex "${1:-32}"; }

# ── Bloqueo entre ejecuciones simultáneas ─────────────────────────────────────
# Se mantiene hasta que el script termina (descriptor 9), así que cubre la
# elección de puertos y la escritura del fichero. Sin flock (macOS) se sigue
# sin bloqueo, como antes. Se abre en modo añadir para no truncar nada si la
# ruta resultara ser un enlace a otro fichero.
if command -v flock >/dev/null 2>&1; then
  exec 9>>"$ENV_LOCK"
  if ! flock -w 60 9; then
    echo "No se pudo tomar el bloqueo $ENV_LOCK en 60 s." >&2; exit 1
  fi
fi

# ── Reuso si ya existe y no es --fresh ────────────────────────────────────────
if [[ -f "$ENV_DEV" && $FRESH -eq 0 ]]; then
  log "Reutilizando $(basename "$ENV_DEV") existente (usa 'make dev-clean' para regenerar)."
  exit 0
fi

# ── Secretos: reusar del .env/.env.dev previo si son válidos, si no, generar ──
PLACEHOLDER_RE='^(cambia_esto.*|change_?me.*|tu_api_key.*|dev_password_local|dev_only_insecure.*)$'

pick_secret() { # pick_secret <clave> <fallback_previo>
  local key="$1" prev="${2:-}" val=""
  for f in "$ENV_USER" "$ENV_DEV"; do
    val="$(read_key "$f" "$key" || true)"
    if [[ -n "$val" && ! "$val" =~ $PLACEHOLDER_RE ]]; then
      printf '%s' "$val"; return 0
    fi
  done
  if [[ -n "$prev" && ! "$prev" =~ $PLACEHOLDER_RE ]]; then
    printf '%s' "$prev"; return 0
  fi
  printf ''  # vacío → el llamador genera uno nuevo
}

# UID/GID reales del host — para que db-backup corra como este usuario en
# vez de root (ver docker-compose.dev.yml). `id -u`/`id -g` son estables
# entre ejecuciones, no hace falta persistirlos como un secreto.
HOST_UID="$(id -u)"
HOST_GID="$(id -g)"

PREV_PG_PASS="$(read_key "$ENV_DEV" POSTGRES_PASSWORD || true)"
PREV_PGADMIN_PASS="$(read_key "$ENV_DEV" PGADMIN_PASSWORD || true)"

POSTGRES_USER="$(read_key "$ENV_USER" POSTGRES_USER || true)";        POSTGRES_USER="${POSTGRES_USER:-cryptotracker}"
POSTGRES_DB="$(read_key "$ENV_USER" POSTGRES_DB || true)";            POSTGRES_DB="${POSTGRES_DB:-cryptotracker}"
POSTGRES_PASSWORD="$(pick_secret POSTGRES_PASSWORD "$PREV_PG_PASS")"; [[ -z "$POSTGRES_PASSWORD" ]] && POSTGRES_PASSWORD="$(rand_hex 16)"
# Password de pgAdmin: independiente del de Postgres (antes se reutilizaba
# POSTGRES_PASSWORD, comprometer uno comprometía el otro).
PGADMIN_PASSWORD="$(pick_secret PGADMIN_PASSWORD "$PREV_PGADMIN_PASS")"; [[ -z "$PGADMIN_PASSWORD" ]] && PGADMIN_PASSWORD="$(rand_hex 16)"
COINGECKO_BASE_URL="$(read_key "$ENV_USER" COINGECKO_BASE_URL || true)"; COINGECKO_BASE_URL="${COINGECKO_BASE_URL:-https://api.coingecko.com/api/v3}"
COINGECKO_API_KEY="$(read_key "$ENV_USER" COINGECKO_API_KEY || true)"

PREV_WALLET_SYNC_KEY="$(read_key "$ENV_DEV" WALLET_SYNC_ENCRYPTION_KEY || true)"
WALLET_SYNC_ENCRYPTION_KEY="$(pick_secret WALLET_SYNC_ENCRYPTION_KEY "$PREV_WALLET_SYNC_KEY")"; [[ -z "$WALLET_SYNC_ENCRYPTION_KEY" ]] && WALLET_SYNC_ENCRYPTION_KEY="$(openssl rand -base64 32)"
ETHERSCAN_API_KEY="$(read_key "$ENV_USER" ETHERSCAN_API_KEY || true)"
BLOCKFROST_API_KEY="$(read_key "$ENV_USER" BLOCKFROST_API_KEY || true)"
SUBSCAN_API_KEY="$(read_key "$ENV_USER" SUBSCAN_API_KEY || true)"

# ── Puertos host libres ───────────────────────────────────────────────────────
log "Asignando puertos host libres..."
reserve_worktree_ports
pick_free_port "$BASE_FRONTEND" FRONTEND_HOST_PORT
pick_free_port "$BASE_FRONTEND_PROD" FRONTEND_PROD_HOST_PORT
pick_free_port "$BASE_BACKEND" BACKEND_HOST_PORT
pick_free_port "$BASE_PG" PG_HOST_PORT
pick_free_port "$BASE_PGADMIN" PGADMIN_HOST_PORT

# ── Escribir .env.dev (0600: contiene secretos) ───────────────────────────────
umask 077
cat > "$ENV_DEV" <<EOF
# Generado por scripts/dev-env.sh — NO commitear (ya está en .gitignore).
# Secretos aleatorios por proyecto + puertos host libres.
# Regenerar con: make dev-clean   (o)   scripts/dev-env.sh --fresh
COMPOSE_PROJECT_NAME=${PROJECT_NAME}
NODE_ENV=development

# UID/GID reales del host — para que db-backup corra como este usuario en
# vez de root (evita depender de permisos abiertos o capabilities extra).
HOST_UID=${HOST_UID}
HOST_GID=${HOST_GID}

POSTGRES_USER=${POSTGRES_USER}
POSTGRES_PASSWORD=${POSTGRES_PASSWORD}
POSTGRES_DB=${POSTGRES_DB}

# Password de login de pgAdmin (perfil 'tools'), propio y distinto del de Postgres
PGADMIN_PASSWORD=${PGADMIN_PASSWORD}

COINGECKO_BASE_URL=${COINGECKO_BASE_URL}
COINGECKO_API_KEY=${COINGECKO_API_KEY}

# Verificación de saldos on-chain (ver backend/src/modules/walletSync)
WALLET_SYNC_ENCRYPTION_KEY=${WALLET_SYNC_ENCRYPTION_KEY}
ETHERSCAN_API_KEY=${ETHERSCAN_API_KEY}
BLOCKFROST_API_KEY=${BLOCKFROST_API_KEY}
SUBSCAN_API_KEY=${SUBSCAN_API_KEY}

# Puertos host (loopback) auto-asignados
FRONTEND_HOST_PORT=${FRONTEND_HOST_PORT}
FRONTEND_PROD_HOST_PORT=${FRONTEND_PROD_HOST_PORT}
BACKEND_HOST_PORT=${BACKEND_HOST_PORT}
PG_HOST_PORT=${PG_HOST_PORT}
PGADMIN_HOST_PORT=${PGADMIN_HOST_PORT}
EOF

# Carpeta de copias propia (demo): no se mezcla con las del entorno de desarrollo.
if [[ -n "$BACKUP_DIR_OVERRIDE" ]]; then
  printf '\n# Carpeta de copias de este entorno\nBACKUP_HOST_DIR_DEV=%s\n' "$BACKUP_DIR_OVERRIDE" >> "$ENV_DEV"
fi

log "Escrito $(basename "$ENV_DEV") (0600)."
log "→ Frontend: http://localhost:${FRONTEND_HOST_PORT}"
log "→ Backend:  http://localhost:${BACKEND_HOST_PORT}"
log "→ Postgres: localhost:${PG_HOST_PORT} (user=${POSTGRES_USER} db=${POSTGRES_DB})"
