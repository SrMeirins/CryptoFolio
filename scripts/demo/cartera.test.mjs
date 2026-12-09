import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ACTIVOS, TRASPASOS, generarCartera } from './cartera.mjs'

// Cartera de demostración (versión 1.0): sintética, coherente y determinista.
const filas = () => generarCartera().trim().split('\n').slice(1).map(l => l.split(','))

test('determinista: la misma semilla da el mismo CSV; otra, otro', () => {
  assert.equal(generarCartera(), generarCartera())
  assert.notEqual(generarCartera({ semilla: 1 }), generarCartera())
})

test('cabecera de Binance y solo operaciones que el importador admite', () => {
  assert.equal(generarCartera().split('\n')[0], 'User ID,Time,Account,Operation,Coin,Change,Remark')
  const admitidas = new Set(['Deposit', 'Fiat Withdraw', 'Transaction Spend', 'Transaction Buy', 'Transaction Fee', 'Transaction Sold', 'Transaction Revenue', 'Staking Rewards', 'Withdraw'])
  for (const f of filas()) assert.ok(admitidas.has(f[3]), f[3])
})

test('nada en el futuro respecto a noviembre de 2026 y en orden cronológico', () => {
  const fechas = filas().map(f => f[1])
  assert.ok(fechas.every(d => d < '26-11-01'))
  assert.deepEqual([...fechas].sort(), fechas)
})

test('ningún saldo de cripto queda en negativo', () => {
  const saldo = Object.fromEntries(Object.keys(ACTIVOS).map(k => [k, 0]))
  for (const [, , , , moneda, cambio] of filas()) {
    if (moneda in saldo) {
      saldo[moneda] += Number(cambio)
      assert.ok(saldo[moneda] > -1e-9, `${moneda} en negativo`)
    }
  }
})

test('con tabla de cierres, compra al precio de mercado de su día', () => {
  const precios = { BTC: { '2022-12-01': 50000 } }
  const csv = generarCartera({ precios })
  const lineas = csv.trim().split('\n').map(l => l.split(','))
  const i = lineas.findIndex(f => f[3] === 'Transaction Buy' && f[4] === 'BTC')
  const euros = -Number(lineas[i - 1][5]) // la fila de coste va justo antes
  const cantidad = Number(lineas[i][5])
  assert.ok(Math.abs(euros / cantidad - 50000) / 50000 < 0.01)
})

test('hay ventas y cada segundo vende un solo activo (el importador rechaza dos)', () => {
  const porSegundo = new Map()
  for (const [, t, , op, moneda] of filas()) {
    if (op !== 'Transaction Sold') continue
    porSegundo.set(t, new Set([...(porSegundo.get(t) ?? []), moneda]))
  }
  assert.ok(porSegundo.size > 0, 'sin ventas')
  for (const [t, activos] of porSegundo) assert.equal(activos.size, 1, `varios activos vendidos en ${t}`)
})

test('una sola retirada de cripto, sin destino (#681)', () => {
  const retiradas = filas().filter(f => f[3] === 'Withdraw')
  assert.equal(retiradas.length, 1)
  assert.deepEqual(retiradas[0].slice(2, 6), ['Spot', 'Withdraw', 'LINK', '-2.000'])
})

test('traspasos (#681): retiradas con destino propio y externo, transferencia interna con comisión y depósitos emparejados', () => {
  const tipos = TRASPASOS.map(t => t.operationType)
  assert.ok(tipos.includes('TRANSFER_INTERNAL'))
  assert.ok(TRASPASOS.some(t => t.operationType === 'WITHDRAW' && t.destinoExterno))
  assert.ok(TRASPASOS.some(t => t.operationType === 'TRANSFER_INTERNAL' && t.feeAmount > 0))
  const depositos = TRASPASOS.filter(t => t.operationType === 'DEPOSIT_CRYPTO')
  assert.ok(depositos.length > 0)
  // Cada depósito es la llegada de una retirada a su wallet, minutos después: la
  // misma cantidad, o hasta un 1 % menos si la retirada no trae su comisión.
  const llega = (t, d) => t.amount === d.amount || (!t.feeAmount && d.amount < t.amount && t.amount - d.amount <= 0.01 * t.amount)
  assert.ok(depositos.some(d => !TRASPASOS.some(t => t.operationType === 'WITHDRAW' && t.amount === d.amount && t.asset === d.asset)),
    'falta una llegada con la comisión descontada')
  for (const d of depositos) {
    const salida = TRASPASOS.find(t => t.operationType === 'WITHDRAW' && t.destino === d.origen && t.asset === d.asset && llega(t, d))
    assert.ok(salida, `depósito ${d.asset} ${d.timestamp} sin su retirada`)
    const delta = Date.parse(d.timestamp) - Date.parse(salida.timestamp)
    assert.ok(delta >= 0 && delta < 60 * 60 * 1000)
  }
  // Solo activos sin ventas ni staking en la demo, y nada en el futuro.
  for (const t of TRASPASOS) {
    assert.ok(['BTC', 'LINK', 'DOT'].includes(t.asset), t.asset)
    assert.ok(t.timestamp < '2026-11-01')
  }
})
