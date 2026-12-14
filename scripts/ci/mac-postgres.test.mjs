// Los instaladores de macOS x64 y arm64 se empaquetan en el mismo runner arm64,
// pero npm solo instala el paquete de Postgres de la máquina: sin estos ganchos
// el x64 salía sin @embedded-postgres/darwin-x64 y no arrancaba (#714).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { arquitecturasMachO, arquitecturaDeArtefacto, comprobarApp, faltanArtefactos } from './check-mac-artifacts.mjs'

const { beforePack, afterPack, instalarPaquete, descargarConNpm } = createRequire(import.meta.url)('../../electron/packaging/mac-postgres.js')

const CPU = { x64: 0x01000007, arm64: 0x0100000c }
const BINARIOS = ['initdb', 'pg_ctl', 'postgres']

function machoUniversal(...archs) {
  const b = Buffer.alloc(8 + 20 * archs.length)
  b.writeUInt32BE(0xcafebabe, 0)
  b.writeUInt32BE(archs.length, 4)
  archs.forEach((a, i) => b.writeUInt32BE(CPU[a], 8 + 20 * i))
  return b
}

function machoSimple(arch) {
  const b = Buffer.alloc(32)
  b.writeUInt32LE(0xfeedfacf, 0)
  b.writeUInt32LE(CPU[arch], 4)
  return b
}

const temporal = () => mkdtempSync(path.join(tmpdir(), 'mac-pg-'))

function crearPaquete(dir, { binario = machoUniversal('x64', 'arm64'), enlace = true, version = '1.2.3' } = {}) {
  const native = path.join(dir, 'native')
  mkdirSync(path.join(native, 'bin'), { recursive: true })
  mkdirSync(path.join(native, 'lib'), { recursive: true })
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version }))
  for (const b of BINARIOS) writeFileSync(path.join(native, 'bin', b), binario)
  writeFileSync(path.join(native, 'lib', 'libpq.5.dylib'), 'lib')
  writeFileSync(path.join(native, 'pg-symlinks.json'),
    JSON.stringify([{ source: 'native/lib/libpq.5.dylib', target: 'native/lib/libpq.dylib' }]))
  if (enlace) symlinkSync('libpq.5.dylib', path.join(native, 'lib', 'libpq.dylib'))
}

const rutaPaquete = (raiz, arch) =>
  path.join(raiz, 'CryptoFolio.app/Contents/Resources/app/node_modules/@embedded-postgres', `darwin-${arch}`)

test('arquitecturasMachO lee binarios universales y simples', () => {
  assert.deepEqual(arquitecturasMachO(machoUniversal('x64', 'arm64')), ['x64', 'arm64'])
  assert.deepEqual(arquitecturasMachO(machoSimple('arm64')), ['arm64'])
  assert.deepEqual(arquitecturasMachO(Buffer.from('#!/bin/sh\n')), [])
})

test('la arquitectura de cada artefacto sale de su nombre', () => {
  assert.equal(arquitecturaDeArtefacto('CryptoFolio-1.3.0-arm64.dmg'), 'arm64')
  assert.equal(arquitecturaDeArtefacto('CryptoFolio-1.3.0-arm64-mac.zip'), 'arm64')
  assert.equal(arquitecturaDeArtefacto('CryptoFolio-1.3.0.dmg'), 'x64')
  assert.equal(arquitecturaDeArtefacto('CryptoFolio-1.3.0-mac.zip'), 'x64')
})

test('exige un zip y un dmg por arquitectura', () => {
  const completos = ['A-1.0.0.dmg', 'A-1.0.0-arm64.dmg', 'A-1.0.0-mac.zip', 'A-1.0.0-arm64-mac.zip']
  assert.deepEqual(faltanArtefactos(completos), [])
  assert.deepEqual(faltanArtefactos(completos.slice(1)), ['dmg x64'])
  assert.equal(faltanArtefactos([]).length, 4)
})

test('una app con el paquete de su arquitectura pasa', () => {
  const raiz = temporal()
  crearPaquete(rutaPaquete(raiz, 'x64'))
  assert.deepEqual(comprobarApp(raiz, 'x64'), [])
})

test('una app x64 que solo lleva el paquete arm64 falla', () => {
  const raiz = temporal()
  crearPaquete(rutaPaquete(raiz, 'arm64'))
  const errores = comprobarApp(raiz, 'x64')
  assert.ok(errores.some(e => e.includes('darwin-x64') && e.includes('postgres')), errores.join('\n'))
})

test('falla si el binario no contiene la arquitectura del artefacto', () => {
  const raiz = temporal()
  crearPaquete(rutaPaquete(raiz, 'x64'), { binario: machoSimple('arm64') })
  assert.ok(comprobarApp(raiz, 'x64').some(e => e.includes('no contiene código x64')))
})

test('falla si faltan los enlaces de las bibliotecas', () => {
  const raiz = temporal()
  crearPaquete(rutaPaquete(raiz, 'x64'), { enlace: false })
  assert.ok(comprobarApp(raiz, 'x64').some(e => e.includes('libpq.dylib')))
})

const contexto = (appOutDir, arch, plataforma = 'darwin') => ({
  appOutDir,
  arch: { x64: 1, arm64: 3 }[arch],
  electronPlatformName: plataforma,
  packager: { appInfo: { productFilename: 'CryptoFolio' } },
})

test('afterPack quita el paquete de la otra arquitectura', async () => {
  const raiz = temporal()
  crearPaquete(rutaPaquete(raiz, 'x64'))
  crearPaquete(rutaPaquete(raiz, 'arm64'))
  await afterPack(contexto(raiz, 'x64'))
  assert.ok(existsSync(rutaPaquete(raiz, 'x64')))
  assert.ok(!existsSync(rutaPaquete(raiz, 'arm64')))
})

test('afterPack falla si la app no lleva el paquete de su arquitectura', async () => {
  const raiz = temporal()
  crearPaquete(rutaPaquete(raiz, 'arm64'))
  await assert.rejects(async () => afterPack(contexto(raiz, 'x64')), /darwin-x64/)
})

for (const [plataforma, nombre] of [['linux', 'Linux'], ['win32', 'Windows']]) {
  test(`el instalador de ${nombre} no arrastra los paquetes de macOS de un empaquetado anterior`, async () => {
    const raiz = temporal()
    const modulos = path.join(raiz, 'resources/app/node_modules/@embedded-postgres')
    for (const p of ['darwin-x64', 'darwin-arm64', 'linux-x64']) crearPaquete(path.join(modulos, p))
    await afterPack(contexto(raiz, 'x64', plataforma))
    assert.deepEqual(readdirSync(modulos), ['linux-x64'])
  })
}

test('la app de macOS no arrastra el paquete de Postgres de la máquina que empaqueta', async () => {
  const raiz = temporal()
  crearPaquete(rutaPaquete(raiz, 'x64'))
  crearPaquete(path.join(path.dirname(rutaPaquete(raiz, 'x64')), 'linux-x64'))
  await afterPack(contexto(raiz, 'x64'))
  assert.deepEqual(readdirSync(path.dirname(rutaPaquete(raiz, 'x64'))), ['darwin-x64'])
})

test('beforePack no descarga nada fuera de macOS', () => {
  beforePack(contexto('/no-existe', 'x64', 'linux'), () => assert.fail('no debe descargar'))
})

// Paquete sintético con la forma del de npm (carpeta package/ y script de enlaces).
function proyectoConTarball({ integridad } = {}) {
  const origen = temporal()
  const paquete = path.join(origen, 'package')
  crearPaquete(paquete, { enlace: false })
  mkdirSync(path.join(paquete, 'scripts'))
  writeFileSync(path.join(paquete, 'scripts', 'hydrate-symlinks.js'),
    "const fs = require('fs')\n"
    + "fs.symlinkSync('libpq.5.dylib', 'native/lib/libpq.dylib')\n"
    + "fs.writeFileSync('entorno.json', JSON.stringify(Object.keys(process.env)))\n")
  const tarball = path.join(origen, 'paquete.tgz')
  execFileSync('tar', ['-czf', tarball, '-C', origen, 'package'])
  const proyecto = temporal()
  const entrada = {
    version: '1.2.3',
    integrity: integridad ?? `sha512-${createHash('sha512').update(readFileSync(tarball)).digest('base64')}`,
  }
  writeFileSync(path.join(proyecto, 'package-lock.json'), JSON.stringify({
    packages: Object.fromEntries(['x64', 'arm64'].map(a => [`node_modules/@embedded-postgres/darwin-${a}`, entrada])),
  }))
  return { proyecto, descargar: () => tarball }
}

test('instala la versión del lockfile y crea los enlaces', () => {
  const { proyecto, descargar } = proyectoConTarball()
  let pedido
  instalarPaquete(proyecto, 'x64', especificacion => { pedido = especificacion; return descargar() })
  assert.equal(pedido, '@embedded-postgres/darwin-x64@1.2.3')
  const destino = path.join(proyecto, 'node_modules/@embedded-postgres/darwin-x64')
  for (const f of ['native/bin/postgres', 'native/lib/libpq.dylib']) assert.ok(existsSync(path.join(destino, f)), f)
})

test('rechaza una descarga que no coincide con la integridad del lockfile', () => {
  const { proyecto, descargar } = proyectoConTarball({ integridad: 'sha512-otra' })
  assert.throws(() => instalarPaquete(proyecto, 'x64', descargar), /integridad/)
  assert.ok(!existsSync(path.join(proyecto, 'node_modules/@embedded-postgres/darwin-x64')))
})

const instalado = (proyecto, arch) => path.join(proyecto, 'node_modules/@embedded-postgres', `darwin-${arch}`)
const empaquetar = (proyecto, descargar) =>
  beforePack({ electronPlatformName: 'darwin', packager: { projectDir: proyecto } }, descargar)

test('beforePack completa la arquitectura que npm no instaló', () => {
  const { proyecto, descargar } = proyectoConTarball()
  crearPaquete(instalado(proyecto, 'arm64'))
  const pedidos = []
  empaquetar(proyecto, e => { pedidos.push(e); return descargar() })
  assert.deepEqual(pedidos, ['@embedded-postgres/darwin-x64@1.2.3'])
  for (const arch of ['x64', 'arm64']) assert.ok(existsSync(path.join(instalado(proyecto, arch), 'native/bin/postgres')), arch)
})

for (const [caso, estropear] of [
  ['de otra versión', dir => crearPaquete(dir, { version: '1.0.0' })],
  ['sin los enlaces de las bibliotecas', dir => crearPaquete(dir, { enlace: false })],
  ['sin package.json', dir => { crearPaquete(dir); rmSync(path.join(dir, 'package.json')) }],
  ['sin el binario', dir => { crearPaquete(dir); rmSync(path.join(dir, 'native/bin/postgres')) }],
]) {
  test(`beforePack reinstala un paquete ${caso}`, () => {
    const { proyecto, descargar } = proyectoConTarball()
    crearPaquete(instalado(proyecto, 'arm64'))
    estropear(instalado(proyecto, 'x64'))
    let descargas = 0
    empaquetar(proyecto, () => { descargas++; return descargar() })
    assert.equal(descargas, 1)
    assert.ok(existsSync(path.join(instalado(proyecto, 'x64'), 'native/lib/libpq.dylib')))
  })
}

function conTokens(fn) {
  const previo = { ...process.env }
  Object.assign(process.env, { GH_TOKEN: 'sintetico', GITHUB_TOKEN: 'sintetico' })
  try {
    return fn()
  } finally {
    process.env = previo
  }
}

test('el script de enlaces del paquete no recibe los tokens de GitHub', () => {
  const { proyecto, descargar } = proyectoConTarball()
  conTokens(() => instalarPaquete(proyecto, 'x64', descargar))
  const variables = JSON.parse(readFileSync(path.join(instalado(proyecto, 'x64'), 'entorno.json'), 'utf8'))
  assert.ok(variables.includes('PATH'))
  assert.deepEqual(variables.filter(v => /^(GH|GITHUB)_TOKEN$/.test(v)), [])
})

test('npm pack no recibe los tokens de GitHub', () => {
  const bin = temporal()
  // npm falso: deja como "tarball" las variables de entorno que le llegan.
  writeFileSync(path.join(bin, 'npm'), '#!/bin/sh\nenv > "$4/entorno.tgz"\n')
  chmodSync(path.join(bin, 'npm'), 0o755)
  const entorno = conTokens(() => {
    process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`
    return readFileSync(descargarConNpm('paquete@1.0.0'), 'utf8')
  })
  assert.match(entorno, /^PATH=/m)
  assert.doesNotMatch(entorno, /^(GH|GITHUB)_TOKEN=/m)
})

const SCRIPT = path.join(import.meta.dirname, 'check-mac-artifacts.mjs')
const verificar = dir => spawnSync(process.execPath, [SCRIPT, dir, '--solo-zip'], { encoding: 'utf8' })

function crearZip(dir, arch) {
  const raiz = temporal()
  crearPaquete(rutaPaquete(raiz, arch))
  const nombre = `CryptoFolio-1.0.0${arch === 'arm64' ? '-arm64' : ''}-mac.zip`
  execFileSync('zip', ['-qry', path.join(dir, nombre), 'CryptoFolio.app'], { cwd: raiz })
}

test('el script termina con error si falta un artefacto', () => {
  const dir = temporal()
  crearZip(dir, 'x64')
  const r = verificar(dir)
  assert.equal(r.status, 1)
  assert.match(r.stderr, /::error::falta el artefacto zip arm64/)
})

test('el script termina con error si un artefacto lleva el paquete de otra arquitectura', () => {
  const dir = temporal()
  crearZip(dir, 'x64')
  const raiz = temporal()
  crearPaquete(rutaPaquete(raiz, 'x64'))
  execFileSync('zip', ['-qry', path.join(dir, 'CryptoFolio-1.0.0-arm64-mac.zip'), 'CryptoFolio.app'], { cwd: raiz })
  const r = verificar(dir)
  assert.equal(r.status, 1)
  assert.match(r.stderr, /CryptoFolio-1\.0\.0-arm64-mac\.zip: falta postgres/)
})

test('el script termina bien con los artefactos completos', () => {
  const dir = temporal()
  for (const arch of ['x64', 'arm64']) crearZip(dir, arch)
  const r = verificar(dir)
  assert.equal(r.status, 0, r.stderr)
})
