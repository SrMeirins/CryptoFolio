// Abre cada .zip y .dmg de macOS y falla si no lleva el Postgres embebido de su
// arquitectura (#714): sin él la app instalada no arranca.
// Uso (desde la raíz): node scripts/ci/check-mac-artifacts.mjs releases
// Fuera de macOS no hay hdiutil: --solo-zip comprueba solo los .zip.
import { execFileSync } from 'node:child_process'
import { closeSync, existsSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const BINARIOS = ['initdb', 'pg_ctl', 'postgres']
const CPU = { 0x01000007: 'x64', 0x0100000c: 'arm64' }

export function arquitecturasMachO(cabecera) {
  if (cabecera.length < 8) return []
  if (cabecera.readUInt32BE(0) === 0xcafebabe) {
    const n = cabecera.readUInt32BE(4)
    const archs = []
    for (let i = 0; i < n && 12 + 20 * i <= cabecera.length; i++) {
      archs.push(CPU[cabecera.readUInt32BE(8 + 20 * i)])
    }
    return archs.filter(Boolean)
  }
  if (cabecera.readUInt32LE(0) === 0xfeedfacf) return [CPU[cabecera.readUInt32LE(4)]].filter(Boolean)
  return []
}

export const arquitecturaDeArtefacto = nombre => (/-arm64[-.]/.test(nombre) ? 'arm64' : 'x64')

export function faltanArtefactos(nombres, tipos = ['zip', 'dmg']) {
  return tipos.flatMap(tipo => ['x64', 'arm64']
    .filter(arch => !nombres.some(n => n.endsWith(`.${tipo}`) && arquitecturaDeArtefacto(n) === arch))
    .map(arch => `${tipo} ${arch}`))
}

function leerCabecera(fichero) {
  const fd = openSync(fichero, 'r')
  try {
    const b = Buffer.alloc(128)
    return b.subarray(0, readSync(fd, b, 0, b.length, 0))
  } finally {
    closeSync(fd)
  }
}

export function comprobarApp(raiz, arch) {
  const app = readdirSync(raiz).find(n => n.endsWith('.app'))
  if (!app) return ['no contiene ninguna .app']
  const paquete = `@embedded-postgres/darwin-${arch}`
  const dir = path.join(raiz, app, 'Contents/Resources/app/node_modules', paquete)
  const errores = []
  for (const binario of BINARIOS) {
    const fichero = path.join(dir, 'native/bin', binario)
    if (!existsSync(fichero)) errores.push(`falta ${binario} de ${paquete}`)
    else if (!arquitecturasMachO(leerCabecera(fichero)).includes(arch)) {
      errores.push(`${binario} de ${paquete} no contiene código ${arch}`)
    }
  }
  const enlaces = path.join(dir, 'native/pg-symlinks.json')
  if (!existsSync(enlaces)) return [...errores, `falta pg-symlinks.json de ${paquete}`]
  // existsSync sigue el enlace: también detecta los rotos.
  for (const { target } of JSON.parse(readFileSync(enlaces, 'utf8'))) {
    if (!existsSync(path.join(dir, target))) errores.push(`falta ${target} de ${paquete}`)
  }
  return errores
}

function comprobarArtefacto(fichero) {
  const destino = mkdtempSync(path.join(tmpdir(), 'mac-artifact-'))
  const esDmg = fichero.endsWith('.dmg')
  try {
    if (esDmg) {
      execFileSync('hdiutil', ['attach', fichero, '-readonly', '-nobrowse', '-mountpoint', destino], { stdio: 'ignore' })
    } else {
      execFileSync('unzip', ['-q', fichero, '-d', destino])
    }
    try {
      return comprobarApp(destino, arquitecturaDeArtefacto(path.basename(fichero)))
    } finally {
      if (esDmg) execFileSync('hdiutil', ['detach', destino, '-force'], { stdio: 'ignore' })
    }
  } finally {
    if (!esDmg) rmSync(destino, { recursive: true, force: true })
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const soloZip = process.argv.includes('--solo-zip')
  const dir = process.argv.slice(2).find(a => !a.startsWith('--')) ?? 'releases'
  const tipos = soloZip ? ['zip'] : ['zip', 'dmg']
  const artefactos = readdirSync(dir).filter(n => tipos.some(t => n.endsWith(`.${t}`)))
  const errores = faltanArtefactos(artefactos, tipos).map(a => `falta el artefacto ${a} en ${dir}`)
  for (const nombre of artefactos) {
    const fallos = comprobarArtefacto(path.join(dir, nombre))
    console.log(`${fallos.length ? 'FALLA' : 'OK'} ${nombre}`)
    errores.push(...fallos.map(f => `${nombre}: ${f}`))
  }
  if (errores.length > 0) {
    for (const e of errores) console.error(`::error::${e}`)
    process.exit(1)
  }
}
