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
const leer = f => readFileSync(join(dir, f), 'utf8')
const job = (f, n) => {
  const j = jobsDe(leer(f)).find(x => x.nombre === n)
  assert.ok(j, `${f}: falta el job ${n}`)
  return j.lineas.join('\n')
}
const sinComentarios = s => s.split('\n').filter(l => !/^\s*#/.test(l)).join('\n')

test('electron/.npmrc fija legacy-peer-deps y ningún workflow repite la bandera', () => {
  assert.match(readFileSync('electron/.npmrc', 'utf8'), /^legacy-peer-deps=true$/m)
  for (const f of ficheros) assert.doesNotMatch(sinComentarios(leer(f)), /--legacy-peer-deps/, `${f}: la bandera va en electron/.npmrc`)
})

test('todo checkout lleva persist-credentials: false', () => {
  for (const f of ficheros) {
    const lineas = leer(f).split('\n')
    lineas.forEach((l, i) => {
      if (!/uses:\s*actions\/checkout@/.test(l)) return
      const bloque = []
      for (const x of lineas.slice(i + 1)) { if (/^\s*- /.test(x) || /^ {2}\S/.test(x) || /^ {4}\S/.test(x)) break; bloque.push(x) }
      assert.ok(bloque.some(x => /^\s+persist-credentials: false\s*$/.test(x)), `${f}:${i + 1}: checkout sin persist-credentials: false`)
    })
  }
})

test('release.yml: verify-tag falla (exit 1) si el commit no está en main o la versión no coincide', () => {
  const v = sinComentarios(job('release.yml', 'verify-tag'))
  assert.match(v, /fetch-depth: 0/)
  assert.match(v, /if ! git merge-base --is-ancestor "\$GITHUB_SHA" origin\/main; then(?:(?!\n\s+fi\b)[\s\S])*?\n\s+exit 1\n\s+fi/)
  assert.match(v, /if ! grep -qF "## \[\$\{VERSION\}\]" CHANGELOG\.md; then(?:(?!\n\s+fi\b)[\s\S])*?\n\s+exit 1\n\s+fi/)
  assert.match(v, /if \[ "\$PAQUETE" != "\$VERSION" \]; then(?:(?!\n\s+fi\b)[\s\S])*?\n\s+exit 1\n\s+fi/)
})

test('release.yml: el encadenado es lint, verify-tag y tests, luego create-draft, build y publish', () => {
  assert.match(job('release.yml', 'create-draft'), /^ {4}needs: \[lint, verify-tag, test-backend, test-electron\]\s*$/m)
  assert.match(job('release.yml', 'build'), /^ {4}needs: create-draft\s*(#.*)?$/m)
  assert.match(job('release.yml', 'publish'), /^ {4}needs: build\s*$/m)
  assert.match(job('release.yml', 'test-backend'), /run: npm test/)
  assert.match(job('release.yml', 'test-electron'), /run: npm test/)
})

test('release.yml: las sumas se contrastan y validan en publish, antes de publicar', () => {
  const pub = sinComentarios(job('release.yml', 'publish'))
  const a = pub.indexOf('sha256sums.mjs unir')
  const b = pub.indexOf('sha256sum -c SHA256SUMS')
  const c = pub.indexOf('gh release upload')
  const d = pub.indexOf('--draft=false')
  assert.ok(a > 0 && a < b && b < c && c < d, 'orden: unir, sha256sum -c, subir, publicar')
  assert.match(pub, /download-artifact@[0-9a-f]{40}/)
  assert.match(pub, /pattern: sumas-\*/)
})

test('_build.yml: cada build calcula sus sumas tras empaquetar y las sube como artefacto', () => {
  const b = sinComentarios(job('_build.yml', 'build'))
  assert.ok(b.indexOf('npm run dist:${{ inputs.platform }}') < b.indexOf('sha256sums.mjs generar'), 'las sumas van después de dist')
  assert.match(b, /name: sumas-\$\{\{ inputs\.platform \}\}/)
})

test('GH_TOKEN nunca en pasos que instalan dependencias ni a nivel de workflow o de job', () => {
  for (const f of ficheros) {
    const t = leer(f)
    const cabecera = t.split('\njobs:')[0]
    assert.doesNotMatch(sinComentarios(cabecera), /GH_TOKEN|GITHUB_TOKEN/, `${f}: token a nivel de workflow`)
    for (const j of jobsDe(t)) {
      const l = j.lineas.filter(x => !/^\s*#/.test(x))
      assert.ok(!l.some(x => /^ {4}env:/.test(x)) || !/GH_TOKEN|GITHUB_TOKEN/.test(l.slice(l.findIndex(x => /^ {4}env:/.test(x)), l.findIndex(x => /^ {4}steps:/.test(x))).join('\n')), `${f}: ${j.nombre} con token a nivel de job`)
      for (const p of j.lineas.join('\n').split(/\n(?= {6}- )/)) {
        if (/GH_TOKEN|GITHUB_TOKEN/.test(sinComentarios(p)) && /npm (ci|install|i)\b/.test(sinComentarios(p))) assert.fail(`${f}: ${j.nombre} mezcla un token con npm ci/install`)
      }
    }
  }
})

test('GH_TOKEN solo donde hace falta: crear el borrador, empaquetar, contrastar y publicar', () => {
  const con = []
  for (const f of ['release.yml', '_build.yml']) {
    for (const j of jobsDe(leer(f))) {
      for (const p of j.lineas.join('\n').split(/\n(?= {6}- )/)) {
        if (/GH_TOKEN:/.test(sinComentarios(p))) con.push(`${f}:${j.nombre}:${(p.match(/name: (.*)/) ?? [])[1]}`)
      }
    }
  }
  assert.deepEqual(con, [
    'release.yml:create-draft:Create draft',
    'release.yml:publish:Contrastar el borrador con las sumas y generar SHA256SUMS',
    'release.yml:publish:Publish draft → release',
    '_build.yml:build:Package (publicar)',
    '_build.yml:build:Package (sin publicar)',
  ])
})

test('la versión ya no se inyecta: la fija /cerrar-epica y verify-tag la exige', () => {
  assert.doesNotMatch(sinComentarios(leer('_build.yml')), /npm pkg set version|inputs\.version/)
})
