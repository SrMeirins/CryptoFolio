import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ESCRITORES } from './e2e/escritores'
import { proyectosE2E } from './proyectosE2E'

describe('proyectos de e2e (#744)', () => {
  it('cada escritor es un spec que existe', () => {
    for (const f of ESCRITORES) expect(existsSync(`e2e/${f}.spec.ts`), f).toBe(true)
  })

  it('encadena los escritores uno tras otro, después de la lectura', () => {
    const proyectos = proyectosE2E({})
    expect(proyectos[0].name).toBe('lectura')
    expect(proyectos).toHaveLength(ESCRITORES.length + 1)
    proyectos.slice(1).forEach((p, i) => expect(p.dependencies).toEqual([proyectos[i].name]))
  })

  it('al pedir ficheros concretos no encadena nada', () => {
    expect(proyectosE2E({}, true).every(p => p.dependencies === undefined)).toBe(true)
  })

  it('un spec escritor no corre en el proyecto de lectura y sí en el suyo', () => {
    const [lectura, primero] = proyectosE2E({})
    const ruta = `/x/e2e/${ESCRITORES[0]}.spec.ts`
    expect((lectura.testIgnore as RegExp[]).some(r => r.test(ruta))).toBe(true)
    expect((primero.testMatch as RegExp).test(ruta)).toBe(true)
    expect((lectura.testIgnore as RegExp[]).some(r => r.test('/x/e2e/fiscal-menu.spec.ts'))).toBe(false)
  })

  it('un spec que crea operaciones por API está en la lista de escritores', () => {
    const escribe = readdirSync('e2e').filter(f => f.endsWith('.spec.ts'))
      .filter(f => /post\('\/api\/transactions\/manual/.test(readFileSync(`e2e/${f}`, 'utf8')))
      .map(f => f.replace('.spec.ts', ''))
    for (const f of escribe) expect(ESCRITORES as readonly string[], f).toContain(f)
  })
})

describe('esperas fijas en los e2e (#744)', () => {
  it('ningún spec usa waitForTimeout: se espera a una condición', () => {
    const con = readdirSync('e2e').filter(f => f.endsWith('.ts'))
      .filter(f => /waitForTimeout/.test(readFileSync(`e2e/${f}`, 'utf8')))
    expect(con).toEqual([])
  })
})
