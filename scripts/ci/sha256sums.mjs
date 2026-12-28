// Sumas SHA-256 de los instaladores de la release (#743).
//   generar <carpeta> <salida>: suma cada instalador de <carpeta> (releases/) en su job de build.
//   unir <carpeta-sumas> <carpeta-descargas> <salida>: comprueba lo descargado del borrador contra
//     las sumas de los builds, exige un instalador por plataforma y escribe SHA256SUMS.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const EXTENSIONES = /\.(exe|dmg|zip|deb|blockmap)$|^latest.*\.yml$/

// Un instalador por plataforma y los metadatos de actualización. Linux solo
// genera .deb (electron-builder.config.js); su latest-linux.yml no se exige
// (no verificado que se genere).
export const REQUERIDOS = [
  ['instalador de Windows (.exe)', n => n.endsWith('.exe')],
  ['instalador de macOS (.dmg o .zip)', n => /\.(dmg|zip)$/.test(n)],
  ['instalador de Linux (.deb o .AppImage)', n => /\.(deb|AppImage)$/.test(n)],
  ['latest.yml', n => n === 'latest.yml'],
  ['latest-mac.yml', n => n === 'latest-mac.yml'],
]

const sha256 = f => createHash('sha256').update(readFileSync(f)).digest('hex')
const ficheros = dir => readdirSync(dir).filter(n => statSync(join(dir, n)).isFile()).sort()

export function generar(dir) {
  return ficheros(dir).filter(n => EXTENSIONES.test(n)).map(n => `${sha256(join(dir, n))}  ${n}\n`).join('')
}

export function leerSumas(texto) {
  const mapa = new Map()
  for (const l of texto.split('\n').filter(Boolean)) {
    const m = l.match(/^([0-9a-f]{64}) {2}(.+)$/)
    if (!m) throw new Error(`línea de sumas no válida: ${l}`)
    if (mapa.has(m[2]) && mapa.get(m[2]) !== m[1]) throw new Error(`${m[2]}: dos sumas distintas en los builds`)
    mapa.set(m[2], m[1])
  }
  return mapa
}

export function unir(sumasDir, descargasDir) {
  const esperadas = leerSumas(ficheros(sumasDir).map(n => readFileSync(join(sumasDir, n), 'utf8')).join(''))
  const descargados = ficheros(descargasDir).filter(n => n !== 'SHA256SUMS')
  const errores = []
  for (const [nombre, hay] of REQUERIDOS) if (!descargados.some(hay)) errores.push(`falta en el borrador: ${nombre}`)
  for (const n of descargados) {
    if (!esperadas.has(n)) errores.push(`${n}: en el borrador pero sin suma de su build`)
    else if (esperadas.get(n) !== sha256(join(descargasDir, n))) errores.push(`${n}: la suma no coincide con la de su build`)
  }
  for (const n of esperadas.keys()) if (!descargados.includes(n)) errores.push(`${n}: calculado en el build pero ausente del borrador`)
  if (errores.length) throw new Error(errores.join('\n'))
  return [...esperadas].sort(([a], [b]) => (a < b ? -1 : 1)).map(([n, h]) => `${h}  ${n}\n`).join('')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [modo, ...a] = process.argv.slice(2)
  try {
    if (modo === 'generar') writeFileSync(a[1], generar(a[0]))
    else if (modo === 'unir') writeFileSync(a[2], unir(a[0], a[1]))
    else throw new Error('uso: sha256sums.mjs generar <carpeta> <salida> | unir <sumas> <descargas> <salida>')
  } catch (e) {
    console.error(`::error::${e.message.replaceAll('\n', '%0A')}`)
    process.exit(1)
  }
}
