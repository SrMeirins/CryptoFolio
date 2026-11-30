import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Prueba del script de entorno (scripts/dev-env.sh) en un repositorio
// temporal con dos worktrees: nunca toca el .env.dev del checkout real.
const SCRIPT = fileURLToPath(new URL('./dev-env.sh', import.meta.url))

function git(cwd, ...args) {
  execFileSync('git', args, { cwd, stdio: 'ignore' })
}

// Repositorio temporal con el script copiado y un segundo worktree.
function repoConDosWorktrees() {
  const base = mkdtempSync(join(tmpdir(), 'cf-dev-env-'))
  const principal = join(base, 'principal')
  const otro = join(base, 'otro')
  mkdirSync(join(principal, 'scripts'), { recursive: true })
  copyFileSync(SCRIPT, join(principal, 'scripts', 'dev-env.sh'))
  git(principal, 'init', '-q')
  git(principal, 'add', '.')
  git(principal, '-c', 'user.name=Prueba', '-c', 'user.email=prueba@example.invalid', 'commit', '-qm', 'inicial')
  git(principal, 'worktree', 'add', '-q', '--detach', otro)
  return { base, principal, otro, lock: join(base, 'env.lock') }
}

// Ejecuta el script del worktree con un proyecto y un bloqueo de prueba.
function ejecutar(raiz, lock, proyecto, extra = []) {
  return new Promise((resolve, reject) => {
    const hijo = spawn('bash', [join(raiz, 'scripts', 'dev-env.sh'), ...extra], {
      cwd: raiz,
      env: { ...process.env, CRYPTOFOLIO_PROJECT: proyecto, CRYPTOFOLIO_ENV_LOCK: lock, CRYPTOFOLIO_ENV_FILE: '', CRYPTOFOLIO_BACKUP_DIR: '' },
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    let err = ''
    hijo.stderr.on('data', (d) => { err += d })
    hijo.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`código ${code}: ${err}`))))
  })
}

function puertos(fichero) {
  const texto = readFileSync(fichero, 'utf8')
  return [...texto.matchAll(/^[A-Z_]+_HOST_PORT=(\d+)$/gm)].map((m) => Number(m[1]))
}

test('dos ejecuciones simultáneas en dos worktrees eligen puertos distintos', async () => {
  const { base, principal, otro, lock } = repoConDosWorktrees()
  try {
    await Promise.all([ejecutar(principal, lock, 'cf-prueba-a'), ejecutar(otro, lock, 'cf-prueba-b')])
    const a = puertos(join(principal, '.env.dev'))
    const b = puertos(join(otro, '.env.dev'))
    assert.equal(a.length, 5)
    assert.equal(b.length, 5)
    assert.equal(new Set([...a, ...b]).size, 10, `puertos repetidos: ${a} / ${b}`)
    assert.match(readFileSync(join(otro, '.env.dev'), 'utf8'), /^COMPOSE_PROJECT_NAME=cf-prueba-b$/m)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('con --fresh puede reutilizar sus propios puertos y respeta los del otro worktree', async () => {
  const { base, principal, otro, lock } = repoConDosWorktrees()
  try {
    await ejecutar(principal, lock, 'cf-prueba-a')
    await ejecutar(otro, lock, 'cf-prueba-b')
    const antes = puertos(join(otro, '.env.dev'))
    await ejecutar(otro, lock, 'cf-prueba-b', ['--fresh'])
    const despues = puertos(join(otro, '.env.dev'))
    const ajenos = new Set(puertos(join(principal, '.env.dev')))
    assert.deepEqual(despues, antes)
    assert.ok(despues.every((p) => !ajenos.has(p)))
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('respeta también los puertos del .env.demo de otro worktree', async () => {
  const { base, principal, otro, lock } = repoConDosWorktrees()
  try {
    await ejecutar(principal, lock, 'cf-prueba-a')
    const demo = puertos(join(principal, '.env.dev'))
    renameSync(join(principal, '.env.dev'), join(principal, '.env.demo'))
    await ejecutar(otro, lock, 'cf-prueba-b')
    const nuevos = puertos(join(otro, '.env.dev'))
    assert.ok(nuevos.every((p) => !demo.includes(p)), `puertos repetidos: ${demo} / ${nuevos}`)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('el fichero generado solo lo puede leer su dueño', async () => {
  const { base, principal, lock } = repoConDosWorktrees()
  try {
    await ejecutar(principal, lock, 'cf-prueba-a')
    assert.equal(statSync(join(principal, '.env.dev')).mode & 0o777, 0o600)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})
