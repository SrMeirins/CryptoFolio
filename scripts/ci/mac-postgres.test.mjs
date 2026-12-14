// Los instaladores de macOS x64 y arm64 se empaquetan en el mismo runner arm64,
// pero npm solo instala el paquete de Postgres de la máquina: sin estos ganchos
// el x64 salía sin @embedded-postgres/darwin-x64 y no arrancaba (#714).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { arquitecturasMachO, arquitecturaDeArtefacto, comprobarApp, faltanArtefactos } from './check-mac-artifacts.mjs'

const { beforePack, afterPack, instalarPaquete } = createRequire(import.meta.url)('../../electron/packaging/mac-postgres.js')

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

function crearPaquete(dir, { binario = machoUniversal('x64', 'arm64'), enlace = true } = {}) {
  const native = path.join(dir, 'native')
  mkdirSync(path.join(native, 'bin'), { recursive: true })
  mkdirSync(path.join(native, 'lib'), { recursive: true })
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

test('los ganchos no hacen nada fuera de macOS', async () => {
  await beforePack(contexto('/no-existe', 'x64', 'linux'))
  await afterPack(contexto('/no-existe', 'x64', 'win32'))
})

// Paquete sintético con la forma del de npm (carpeta package/ y script de enlaces).
function proyectoConTarball({ integridad } = {}) {
  const origen = temporal()
  const paquete = path.join(origen, 'package')
  crearPaquete(paquete, { enlace: false })
  mkdirSync(path.join(paquete, 'scripts'))
  writeFileSync(path.join(paquete, 'scripts', 'hydrate-symlinks.js'),
    "require('fs').symlinkSync('libpq.5.dylib', 'native/lib/libpq.dylib')\n")
  const tarball = path.join(origen, 'paquete.tgz')
  execFileSync('tar', ['-czf', tarball, '-C', origen, 'package'])
  const proyecto = temporal()
  writeFileSync(path.join(proyecto, 'package-lock.json'), JSON.stringify({
    packages: {
      'node_modules/@embedded-postgres/darwin-x64': {
        version: '1.2.3',
        integrity: integridad ?? `sha512-${createHash('sha512').update(readFileSync(tarball)).digest('base64')}`,
      },
    },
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
