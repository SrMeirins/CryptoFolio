# ─────────────────────────────────────────────────────────────────────────────
# CryptoFolio — Makefile de DESARROLLO Dockerizado (uso interno del equipo)
#
# Todos los targets de este Makefile usan docker-compose.dev.yml — el stack
# de desarrollo, nunca el de producción. Un usuario final NO necesita este
# Makefile: solo necesita `docker compose up -d` con docker-compose.yml
# (ver README.md, sección de instalación).
#
# Todo el stack usa un `.env.dev` (gitignoreado, generado) con secretos
# aleatorios y puertos host libres → arranca SIEMPRE sin colisionar con otras
# apps dockerizadas y sin configurar nada a mano.
#
# Atajo:  make dev        (BBDD con datos, reutiliza volumen si existe)
#         make dev NO_OPEN=1  (igual, sin abrir el navegador del sistema)
#         make dev-clean  (BBDD VACÍA: borra volúmenes y arranca de cero)
#         make test        (las 3 suites: backend+frontend+electron)
#         make help       (lista de comandos)
# ─────────────────────────────────────────────────────────────────────────────

SHELL       := /bin/bash
DEV_ENV     := .env.dev
DEV_COMPOSE_FILE := docker-compose.dev.yml
ENV_SH      := ./scripts/dev-env.sh
# Compose siempre anclado al fichero de dev, nuestro env y el proyecto aislado.
COMPOSE     := docker compose -f $(DEV_COMPOSE_FILE) --env-file $(DEV_ENV)
# Misma carpeta que usa el sidecar db-backup (docker-compose.dev.yml) —
# fuera del repo a propósito, ver comentario ahí. Sobreescribible con
# BACKUP_HOST_DIR_DEV en el entorno si quieres otra ruta.
BACKUP_DIR  := $(shell eval echo $${BACKUP_HOST_DIR_DEV:-~/.local/share/CryptoFolio/backups-dev})

.DEFAULT_GOAL := help
.PHONY: demo demo-datos demo-down help env dev dev-clean rebuild restart tools prod down ps logs logs-backend logs-frontend \
        urls open version psql sh-backend sh-frontend \
        test test-backend test-frontend test-electron lint lint-md typecheck \
        backup restore clean nuke

## ── Ayuda ────────────────────────────────────────────────────────────────────
help: ## Mostrar esta ayuda
	@awk 'BEGIN{FS=":.*?## "}; /^[a-zA-Z0-9_-]+:.*?## /{printf "  \033[36m%-15s\033[0m %s\n", $$1, $$2}' $(MAKEFILE_LIST)

## ── Ciclo de vida ────────────────────────────────────────────────────────────
env: ## Generar .env.dev si no existe (secretos + puertos libres). Idempotente.
	@$(ENV_SH)

# NO_OPEN=1 (cualquier valor no vacío) se salta `make open` (lo usan los workers de /coordinar, que enseñan
# la app con el navegador de Orca en lugar del navegador del sistema).
dev: ## Levantar el stack dev (reutiliza BBDD si existe; NO_OPEN=1 no abre el navegador)
	@$(ENV_SH)
	@mkdir -p "$(BACKUP_DIR)"
	@$(COMPOSE) up -d --build
	@$(MAKE) --no-print-directory urls
	$(if $(NO_OPEN),,@$(MAKE) --no-print-directory open)

dev-clean: ## Levantar LIMPIO (BBDD vacía): down -v + regenera env + up --build
	@echo "⚠️  Se eliminarán los volúmenes (datos de Postgres y CSVs subidos)."
	@$(COMPOSE) down -v --remove-orphans
	@$(ENV_SH) --fresh
	@mkdir -p "$(BACKUP_DIR)"
	@$(COMPOSE) up -d --build
	@$(MAKE) --no-print-directory urls
	@$(MAKE) --no-print-directory open

rebuild: ## Reconstruir imágenes y reiniciar manteniendo datos
	@$(COMPOSE) up -d --build
	@$(MAKE) --no-print-directory urls

restart: ## Reiniciar contenedores (sin reconstruir ni tocar datos)
	@$(COMPOSE) restart
	@$(MAKE) --no-print-directory urls

tools: ## Añadir pgAdmin (perfil 'tools') al stack ya levantado
	@$(ENV_SH)
	@$(COMPOSE) --profile tools up -d
	@echo "pgAdmin → http://$$( $(COMPOSE) --profile tools port pgadmin 8080 2>/dev/null )  (email admin@cryptofolio.app)"

prod: ## Añadir el frontend en modo producción (perfil 'prod') al stack ya levantado
	@$(ENV_SH)
	@$(COMPOSE) --profile prod up -d --build
	@echo "Frontend (prod) → http://$$( $(COMPOSE) --profile prod port frontend-prod 8080 2>/dev/null )"

down: ## Parar el stack (conserva datos y .env.dev)
	@$(COMPOSE) down

## ── Inspección ───────────────────────────────────────────────────────────────
ps: ## Estado de los contenedores y sus puertos asignados
	@$(COMPOSE) ps

logs: ## Seguir logs de todos los servicios
	@$(COMPOSE) logs -f --tail=100

logs-backend: ## Logs solo del backend
	@$(COMPOSE) logs -f --tail=100 backend

logs-frontend: ## Logs solo del frontend
	@$(COMPOSE) logs -f --tail=100 frontend

# ── Demostración (versión 1.0): stack aparte con una cartera sintética ──────────────
# Otro fichero de entorno (.env.demo), otro proyecto de Docker (otros volúmenes y
# puertos libres) y otra carpeta de copias: no toca el entorno de desarrollo.
DEMO_ENV     := .env.demo
DEMO_COMPOSE := BACKEND_NET_SUBNET=10.250.20.0/24 FRONTEND_NET_SUBNET=10.250.21.0/24 docker compose -f $(DEV_COMPOSE_FILE) --env-file $(DEMO_ENV)
DEMO_BACKUPS := $(HOME)/.local/share/CryptoFolio/backups-demo

demo: ## Levantar el stack de demostración vacío (base y puertos propios)
	@CRYPTOFOLIO_ENV_FILE=$(CURDIR)/$(DEMO_ENV) CRYPTOFOLIO_PROJECT=cryptofolio-demo CRYPTOFOLIO_BACKUP_DIR=$(DEMO_BACKUPS) $(ENV_SH)
	@mkdir -p "$(DEMO_BACKUPS)"
	@$(DEMO_COMPOSE) up -d --build postgres backend frontend
	@echo "  Frontend demo: http://$$( $(DEMO_COMPOSE) port frontend 5173 2>/dev/null)"
	@echo "  Backend demo:  http://$$( $(DEMO_COMPOSE) port backend 3001 2>/dev/null)"

demo-datos: ## Cargar en la demo la cartera sintética (scripts/demo/)
	@node scripts/demo/cargar.mjs "http://$$( $(DEMO_COMPOSE) port backend 3001 2>/dev/null)"

demo-down: ## Bajar la demo y BORRAR sus datos (solo los de la demo)
	@$(DEMO_COMPOSE) down -v --remove-orphans

urls: ## Imprimir las URLs reales (resolviendo puertos asignados)
	@f=$$( $(COMPOSE) port frontend 5173 2>/dev/null); \
	b=$$( $(COMPOSE) port backend 3001 2>/dev/null); \
	p=$$( $(COMPOSE) port postgres 5432 2>/dev/null); \
	echo ""; \
	echo "  🖥️   Frontend  → http://$${f:-<sin subir>}"; \
	echo "  🔌   Backend   → http://$${b:-<sin subir>}"; \
	echo "  🐘   Postgres  → $${p:-<sin subir>}"; echo ""

# `up -d` vuelve en cuanto los contenedores arrancan, no cuando Vite ya sirve
# la página: se espera a que el frontend responda (máx. OPEN_TIMEOUT s) para
# que el navegador no abra una pestaña con error de conexión.
OPEN_TIMEOUT ?= 60
open: ## Abrir el frontend en el navegador cuando responda (best-effort, Linux/macOS)
	@f=$$( $(COMPOSE) port frontend 5173 2>/dev/null); \
	if [ -z "$$f" ]; then exit 0; fi; \
	printf '⏳ Esperando a que el frontend responda'; \
	for i in $$(seq 1 $(OPEN_TIMEOUT)); do \
	  if curl -fs -o /dev/null --max-time 2 "http://$$f/"; then echo ' ✓'; break; fi; \
	  printf '.'; sleep 1; \
	  if [ "$$i" -eq $(OPEN_TIMEOUT) ]; then echo ' (sin respuesta tras $(OPEN_TIMEOUT) s, se abre igualmente)'; fi; \
	done; \
	if command -v xdg-open >/dev/null 2>&1; then \
	  xdg-open "http://$$f" >/dev/null 2>&1 & \
	elif command -v open >/dev/null 2>&1; then \
	  open "http://$$f" >/dev/null 2>&1 & \
	fi; \
	true

version: ## Mostrar la versión actual (tag git más cercano)
	@git describe --tags --always

## ── Calidad ──────────────────────────────────────────────────────────────────
# test-backend/test-frontend/lint/typecheck necesitan el stack levantado
# (make dev primero) — corren dentro de los contenedores, no en el host.
test: test-backend test-frontend test-electron ## Correr los tests de los 3 proyectos

test-backend: ## Tests del backend (dentro del contenedor)
	@$(COMPOSE) exec backend npm test

test-frontend: ## Tests del frontend (dentro del contenedor)
	@$(COMPOSE) exec frontend npm test

test-electron: ## Tests de electron (en el host — no tiene contenedor propio)
	@npm test --prefix electron

lint: ## Lint de backend y frontend (electron no tiene lint configurado aún)
	@$(COMPOSE) exec backend npm run lint
	@$(COMPOSE) exec frontend npm run lint

typecheck: ## Typecheck de los 3 proyectos
	@$(COMPOSE) exec backend npm run typecheck
	@$(COMPOSE) exec frontend npm run typecheck
	@cd electron && npx tsc --noEmit

lint-md: ## Lint de todos los ficheros Markdown del repo (en el host, no necesita el stack levantado)
	@npm run lint:md

## ── Acceso ───────────────────────────────────────────────────────────────────
psql: ## Shell psql dentro del contenedor de Postgres
	@$(COMPOSE) exec postgres sh -lc 'psql -U "$$POSTGRES_USER" -d "$$POSTGRES_DB"'

sh-backend: ## Shell dentro del contenedor del backend
	@$(COMPOSE) exec backend sh

sh-frontend: ## Shell dentro del contenedor del frontend
	@$(COMPOSE) exec frontend sh

## ── Backup ───────────────────────────────────────────────────────────────────
backup: ## Backup manual inmediato de Postgres (pg_dump comprimido, fuera del repo)
	@mkdir -p "$(BACKUP_DIR)"
	@chmod 700 "$(BACKUP_DIR)"
	@umask 077; \
	 ts=$$(date +%Y%m%d_%H%M%S); \
	 file="$(BACKUP_DIR)/cryptotracker_manual_$$ts.sql.gz"; \
	 $(COMPOSE) exec -T postgres sh -lc 'pg_dump -U "$$POSTGRES_USER" -d "$$POSTGRES_DB"' | gzip > "$$file"; \
	 echo "Backup escrito en $$file ($$(du -h "$$file" | cut -f1))"

restore: ## Restaurar un backup: make restore FILE=/ruta/al/backup.sql.gz
	@if [ -z "$(FILE)" ]; then echo "Uso: make restore FILE=$(BACKUP_DIR)/archivo.sql.gz"; exit 1; fi
	@echo "⚠️  Esto SOBREESCRIBE la base de datos actual con $(FILE)."
	@read -r -p "¿Continuar? [y/N] " r; \
	 if [ "$$r" = "y" ] || [ "$$r" = "Y" ]; then \
	   gunzip -c "$(FILE)" | $(COMPOSE) exec -T postgres sh -lc 'psql -U "$$POSTGRES_USER" -d "$$POSTGRES_DB"'; \
	   echo "Restauración completada."; \
	 else echo "Cancelado."; fi

## ── Limpieza ─────────────────────────────────────────────────────────────────
clean: ## Bajar el stack y BORRAR volúmenes (datos). Conserva .env.dev
	@$(COMPOSE) down -v --remove-orphans
	@echo "Volúmenes eliminados."

nuke: ## LO TODO: down -v + borra imágenes construidas + borra .env.dev
	@read -r -p "⚠️  Esto borra TODO (datos, imágenes y .env.dev). ¿Continuar? [y/N] " r; \
	 if [ "$$r" = "y" ] || [ "$$r" = "Y" ]; then \
	   $(COMPOSE) down -v --rmi local --remove-orphans; \
	   rm -f $(DEV_ENV); \
	   echo "Stack, volúmenes, imágenes locales y .env.dev eliminados."; \
	 else echo "Cancelado."; fi
