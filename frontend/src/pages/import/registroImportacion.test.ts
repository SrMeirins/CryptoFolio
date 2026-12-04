import { describe, expect, it } from 'vitest'
import { construirRegistro, sinDatosSensibles } from './registroImportacion'
import type { ProgressEvent } from './types'

const resumen = {
  importId: 'abc', archivo: 'mis-datos-maria.csv', nuevas: 10, duplicadas: 2,
  archivos: [{ importId: 'abc', archivo: 'mis-datos-maria.csv', exchange: 'binance', nuevas: 10, duplicadas: 2 }],
  precios: { necesarios: 5, obtenidos: 4, sinPrecio: [{ activo: 'AAA', fecha: '2024-01-01' }] },
  avisos: [{ tipo: 'otro' as const, activo: 'AAA', veces: 3, mensaje: 'Venta de 1,5 AAA' }],
  impacto: [{ year: 2024, antes: 100, despues: 250 }],
}

describe('registro de la importación', () => {
  const log: ProgressEvent[] = [
    { phase: 'importing', message: 'Archivo 1 de 1: mis-datos-maria.csv', t: 1000 },
    { phase: 'importing', message: 'Copia de seguridad previa hecha', t: 2000 },
    { phase: 'prices', message: '🔄 Pre-cargando CoinGecko para: AAA, BBB (2 fechas)...', t: 3000 },
    { phase: 'fifo', message: '⚠ Venta de 1,5 AAA a 0x1234567890abcdef1234567890abcdef12345678', t: 4000 },
    { phase: 'fifo', message: 'G/P neto: +1234.56€', t: 5000 },
    { phase: 'done', message: 'Proceso completado correctamente', resumen, t: 6000 },
  ]
  const texto = construirRegistro(log, { duracionMs: 5000, ahora: new Date('2026-12-04T10:00:00Z') })

  it('no incluye nombres de archivo, importes, direcciones, activos ni el resultado fiscal', () => {
    expect(texto).not.toContain('maria')
    expect(texto).not.toContain('1234.56')
    expect(texto).not.toContain('1,5')
    expect(texto).not.toContain('0x1234')
    expect(texto).not.toContain('BBB')
    expect(texto).not.toContain('G/P')
    expect(texto).not.toContain('250')
  })

  it('sí cuenta lo ocurrido: fases, copia previa y recuentos', () => {
    expect(texto).toContain('Resultado: completada')
    expect(texto).toContain('Copia de seguridad previa hecha')
    expect(texto).toContain('Archivo 1 (binance): 10 nuevas, 2 duplicadas')
    expect(texto).toContain('Precios históricos: 4 de 5 obtenidos, 1 sin precio')
    expect(texto).toContain('Archivo 1 de 1')
  })

  it('el texto es plano: sin emojis ni símbolos', () => {
    expect(texto).not.toMatch(/[⚠✓🔄—→]/u)
  })
})

describe('registro de una importación fallida', () => {
  it('no filtra nombres de archivo, cantidades enteras ni el detalle del error', () => {
    const texto = construirRegistro([
      { phase: 'importing', message: 'Archivo 1 de 2: kraken_JMarin_2026.csv', t: 1 },
      { phase: 'importing', message: '«kraken_JMarin_2026.csv» ya estaba importado: se salta', t: 2 },
      { phase: 'fifo', message: 'Retirada de 1500 BTC sin compras', t: 3 },
      { phase: 'error', message: 'Error: fila 3 valor 987654321', t: 4 },
    ], { duracionMs: 1000, ahora: new Date('2026-12-04T10:00:00Z') })
    expect(texto).not.toMatch(/JMarin|1500|987654321/)
    expect(texto).toContain('Resultado: con error')
    expect(texto).toContain('Archivo 1 de 2')
  })
})

describe('sinDatosSensibles', () => {
  it('oculta correos y hashes largos y deja los recuentos enteros', () => {
    const t = sinDatosSensibles('476 operaciones de a@b.com tx 3f2a9c1d4e5b6a7f8091a2b3c4d5e6f7a8b9c0d1')
    expect(t).toBe('476 operaciones de *** tx ***')
  })
})
