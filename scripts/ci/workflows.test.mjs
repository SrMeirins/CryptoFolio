import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// Endurecimiento de los workflows (#742): límite de tiempo por job y acciones
// externas fijadas por SHA. Análisis por líneas: los workflows usan YAML plano.
const dir = '.github/workflows'
const ficheros = readdirSync(dir).filter(f => f.endsWith('.yml'))

// Los reutilizables (_*.yml) también pasan por estos bucles.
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
      const t = j.lineas.map(l => l.match(/^ {4}timeout-minutes: (\d+)\s*$/)).find(Boolean)
      assert.ok(t, `${f}: el job ${j.nombre} no tiene timeout-minutes`)
      assert.ok(Number(t[1]) >= 1 && Number(t[1]) <= 60, `${f}: ${j.nombre} fuera de 1-60 min`)
    }
  }
})

test('ningún uses: externo sin SHA de 40 caracteres', () => {
  for (const f of ficheros) {
    for (const l of readFileSync(join(dir, f), 'utf8').split('\n')) {
      const m = l.match(/^\s*(?:-\s+)?uses:\s*(\S+)/)
      if (!m || m[1].startsWith('./')) continue
      assert.match(m[1], /@[0-9a-f]{40}$/, `${f}: ${m[1]} sin SHA`)
      assert.match(l, /# v\d+\.\d+\.\d+\s*$/, `${f}: ${m[1]} sin comentario de versión exacta`)
    }
  }
})

test('las imágenes de contenedor y de servicio van con @sha256', () => {
  for (const f of ficheros) {
    for (const l of readFileSync(join(dir, f), 'utf8').split('\n')) {
      const m = l.match(/^\s*image:\s*(\S+)/)
      if (m) assert.match(m[1], /@sha256:[0-9a-f]{64}$/, `${f}: ${m[1]} sin digest`)
    }
  }
})

test('permissions: lectura por defecto y escritura solo en los jobs permitidos de release.yml', () => {
  const escribe = l => /(:\s*write\s*$|write-all)/.test(l.replace(/#.*/, ''))
  for (const f of ficheros) {
    const t = readFileSync(join(dir, f), 'utf8')
    if (!f.startsWith('_')) assert.match(t, /^permissions:\n {2}contents: read$/m, `${f}: sin permissions: contents: read a nivel de workflow`)
    assert.ok(!t.split('\njobs:')[0].split('\n').some(escribe), `${f}: escritura a nivel de workflow`)
    const jobs = jobsDe(t)
    const escriben = jobs.filter(j => j.lineas.some(escribe)).map(j => j.nombre)
    assert.deepEqual(escriben, f === 'release.yml' ? ['create-draft', 'build', 'publish'] : [], `${f}: jobs con permisos de escritura`)
    if (f === 'release.yml') {
      for (const j of jobs.filter(j => j.nombre !== 'lint')) {
        assert.ok(j.lineas.some(l => /^ {4}permissions:/.test(l)), `${f}: el job ${j.nombre} no declara permissions`)
      }
    }
  }
})

test('ci.yml: job lint-md con npm run lint:md dentro, y sin smoke-console', () => {
  const ci = readFileSync(join(dir, 'ci.yml'), 'utf8')
  const job = jobsDe(ci).find(j => j.nombre === 'lint-md')
  assert.ok(job, 'falta el job lint-md')
  assert.ok(job.lineas.some(l => /npm run lint:md/.test(l)), 'lint-md no ejecuta npm run lint:md')
  assert.doesNotMatch(ci, /smoke-console/)
})

// Release endurecida (#743)
test('electron/.npmrc fija legacy-peer-deps y ningún workflow repite la bandera', () => {
  assert.match(readFileSync('electron/.npmrc', 'utf8'), /^legacy-peer-deps=true$/m)
  for (const f of ficheros) {
    assert.doesNotMatch(readFileSync(join(dir, f), 'utf8'), /--legacy-peer-deps/, `${f}: la bandera va en electron/.npmrc`)
  }
})

test('release.yml: tests, tag en main y create-draft depende de todos', () => {
  const t = readFileSync(join(dir, 'release.yml'), 'utf8')
  const jobs = jobsDe(t)
  const nombres = jobs.map(j => j.nombre)
  for (const n of ['verify-tag', 'test-backend', 'test-electron']) assert.ok(nombres.includes(n), `falta ${n}`)
  const draft = jobs.find(j => j.nombre === 'create-draft').lineas.join('\n')
  assert.match(draft, /needs: \[lint, verify-tag, test-backend, test-electron\]/)
  assert.match(t, /merge-base --is-ancestor "\$GITHUB_SHA" origin\/main/)
  assert.match(t, /fetch-depth: 0/)
})

test('GH_TOKEN solo en pasos de empaquetado o de publicación, nunca en la instalación', () => {
  for (const f of ['release.yml', '_build.yml']) {
    const lineas = readFileSync(join(dir, f), 'utf8').split('\n')
    lineas.forEach((l, i) => {
      if (!/GH_TOKEN:/.test(l)) return
      const ini = lineas.slice(0, i).map((x, k) => [x, k]).reverse().find(([x]) => /^ {6}- name:/.test(x))
      assert.ok(ini, `${f}:${i + 1} fuera de un paso`)
      assert.doesNotMatch(ini[0], /Install|Setup|Checkout/i, `${f}:${i + 1} GH_TOKEN en ${ini[0].trim()}`)
      assert.ok(!/^ {4}env:/.test(lineas.slice(0, i).reverse().find(x => /^ {4}\S/.test(x)) ?? ''), `${f}: GH_TOKEN a nivel de job`)
    })
  }
})

test('release.yml: SHA256SUMS se valida con sha256sum -c y se sube', () => {
  const t = readFileSync(join(dir, 'release.yml'), 'utf8')
  assert.match(t, /sha256sum -c SHA256SUMS/)
  assert.match(t, /gh release upload .*SHA256SUMS/)
  assert.ok(t.indexOf('sha256sum -c') < t.indexOf('--draft=false'), 'las sumas van antes de publicar')
})
