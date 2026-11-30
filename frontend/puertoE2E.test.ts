import { describe, expect, it } from 'vitest'
import { puertoE2E, PUERTO_E2E_DEFECTO } from './puertoE2E'

describe('puertoE2E', () => {
  it('usa 4173 sin variable o con ella vacía', () => {
    expect(puertoE2E(undefined)).toBe(PUERTO_E2E_DEFECTO)
    expect(puertoE2E('')).toBe(4173)
    expect(puertoE2E('  ')).toBe(4173)
  })

  it('respeta el puerto indicado', () => {
    expect(puertoE2E('4856')).toBe(4856)
    expect(puertoE2E(' 4900 ')).toBe(4900)
  })

  it('rechaza valores que no son un puerto', () => {
    for (const malo of ['abc', '41.5', '-1', '0', '65536', '4173; rm -rf /']) {
      expect(() => puertoE2E(malo)).toThrow(/E2E_PORT/)
    }
  })
})
