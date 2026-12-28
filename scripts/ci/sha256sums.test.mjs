import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generar, unir } from './sha256sums.mjs'

const NOMBRES = ['a.exe', 'a.dmg', 'a.deb', 'latest.yml', 'latest-mac.yml']
function montar(sobrantes = []) {
  const raiz = mkdtempSync(join(tmpdir(), 'sums-'))
  const rel = join(raiz, 'rel'), sumas = join(raiz, 'sumas'), desc = join(raiz, 'desc')
  for (const d of [rel, sumas, desc]) mkdirSync(d)
  for (const n of [...NOMBRES, ...sobrantes]) { writeFileSync(join(rel, n), `contenido ${n}`); writeFileSync(join(desc, n), `contenido ${n}`) }
  writeFileSync(join(sumas, 'todo.txt'), generar(rel))
  return { rel, sumas, desc }
}

test('generar suma solo instaladores y metadatos, ordenados', () => {
  const { rel } = montar()
  writeFileSync(join(rel, 'builder-debug.yml'), 'x')
  const lineas = generar(rel).trim().split('\n')
  assert.equal(lineas.length, 5)
  assert.ok(lineas.every(l => /^[0-9a-f]{64} {2}\S+$/.test(l)))
})

test('unir acepta lo descargado igual a lo calculado y devuelve el formato de sha256sum', () => {
  const { sumas, desc } = montar()
  assert.equal(unir(sumas, desc).trim().split('\n').length, 5)
})

test('unir falla si un instalador del borrador cambió', () => {
  const { sumas, desc } = montar()
  writeFileSync(join(desc, 'a.exe'), 'manipulado')
  assert.throws(() => unir(sumas, desc), /a\.exe: la suma no coincide/)
})

test('unir falla si hay un fichero sin suma de su build', () => {
  const { sumas, desc } = montar()
  writeFileSync(join(desc, 'extra.exe'), 'ajeno')
  assert.throws(() => unir(sumas, desc), /extra\.exe: en el borrador pero sin suma/)
})

test('unir falla si falta un instalador por plataforma', () => {
  const { rel, sumas, desc } = montar()
  for (const n of ['a.dmg']) { writeFileSync(join(sumas, 'todo.txt'), generar(rel).split('\n').filter(l => !l.endsWith(n)).join('\n') + '\n') }
  // el borrador sin .dmg ni .zip
  const raiz = mkdtempSync(join(tmpdir(), 'desc-'))
  for (const n of NOMBRES.filter(n => n !== 'a.dmg')) writeFileSync(join(raiz, n), `contenido ${n}`)
  assert.throws(() => unir(sumas, raiz), /falta en el borrador: instalador de macOS/)
  void desc
})

test('unir falla si falta latest-mac.yml', () => {
  const { rel, sumas } = montar()
  writeFileSync(join(sumas, 'todo.txt'), generar(rel).split('\n').filter(l => !l.endsWith('latest-mac.yml')).join('\n') + '\n')
  const raiz = mkdtempSync(join(tmpdir(), 'desc-'))
  for (const n of NOMBRES.filter(n => n !== 'latest-mac.yml')) writeFileSync(join(raiz, n), `contenido ${n}`)
  assert.throws(() => unir(sumas, raiz), /falta en el borrador: latest-mac\.yml/)
})

for (const [nombre, falta, esperado] of [
  ['el instalador de Linux (.deb)', 'a.deb', /falta en el borrador: instalador de Linux/],
  ['latest.yml', 'latest.yml', /falta en el borrador: latest\.yml/],
]) {
  test(`unir falla si falta ${nombre}`, () => {
    const { rel, sumas } = montar()
    writeFileSync(join(sumas, 'todo.txt'), generar(rel).split('\n').filter(l => !l.endsWith(`  ${falta}`)).join('\n') + '\n')
    const raiz = mkdtempSync(join(tmpdir(), 'desc-'))
    for (const n of NOMBRES.filter(n => n !== falta)) writeFileSync(join(raiz, n), `contenido ${n}`)
    assert.throws(() => unir(sumas, raiz), esperado)
  })
}
