import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// Endurecimiento de los workflows (#742): límite de tiempo por job y acciones
// externas fijadas por SHA. Análisis por líneas: los workflows usan YAML plano.
const dir = '.github/workflows'
const ficheros = readdirSync(dir).filter(f => f.endsWith('.yml'))

// Jobs de nivel 2 bajo `jobs:`, con sus líneas.
export function jobsDe(texto) {
  const lineas = texto.split('\n')
  const ini = lineas.findIndex(l => l === 'jobs:')
  const jobs = []
  for (const l of lineas.slice(ini + 1)) {
    const m = l.match(/^ {2}([A-Za-z0-9_-]+):\s*$/)
    if (m) jobs.push({ nombre: m[1], lineas: [] })
    else if (jobs.length) jobs.at(-1).lineas.push(l)
  }
  return jobs
}

test('hay workflows que comprobar', () => {
  assert.ok(ficheros.length >= 4)
})

test('todo job con runner propio tiene timeout-minutes', () => {
  for (const f of ficheros) {
    for (const j of jobsDe(readFileSync(join(dir, f), 'utf8'))) {
      const llamaAOtro = j.lineas.some(l => /^ {4}uses:/.test(l))
      if (llamaAOtro) continue // un job que invoca un workflow reutilizable no admite timeout-minutes
      assert.ok(j.lineas.some(l => /^ {4}timeout-minutes: \d+\s*$/.test(l)), `${f}: el job ${j.nombre} no tiene timeout-minutes`)
    }
  }
})

test('ningún uses: externo sin SHA de 40 caracteres', () => {
  for (const f of ficheros) {
    for (const l of readFileSync(join(dir, f), 'utf8').split('\n')) {
      const m = l.match(/^\s*(?:-\s+)?uses:\s*(\S+)/)
      if (!m || m[1].startsWith('./')) continue
      assert.match(m[1], /@[0-9a-f]{40}$/, `${f}: ${m[1]} sin SHA`)
      assert.match(l, /# v?\d/, `${f}: ${m[1]} sin comentario de versión`)
    }
  }
})

test('ci.yml: job lint-md y sin smoke-console', () => {
  const ci = readFileSync(join(dir, 'ci.yml'), 'utf8')
  assert.match(ci, /^ {2}lint-md:/m)
  assert.match(ci, /npm run lint:md/)
  assert.doesNotMatch(ci, /smoke-console/)
})
