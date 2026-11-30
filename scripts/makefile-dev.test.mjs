import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// `make -n` solo imprime las órdenes (y propaga -n a los make anidados): no
// levanta el stack ni genera ni lee el .env.dev.
const RAIZ = fileURLToPath(new URL('..', import.meta.url))

function ordenesDev(...vars) {
  return execFileSync('make', ['-n', '--no-print-directory', 'dev', ...vars], { cwd: RAIZ, encoding: 'utf8' })
}

test('make dev sin NO_OPEN sigue abriendo el navegador', () => {
  assert.match(ordenesDev(), /xdg-open/)
})

test('make dev NO_OPEN=1 no abre ningún navegador', () => {
  const ordenes = ordenesDev('NO_OPEN=1')
  assert.doesNotMatch(ordenes, /\bopen "http/)
  assert.match(ordenes, /up -d --build/)
})
