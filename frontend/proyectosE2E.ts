import type { Project } from '@playwright/test'
import { ESCRITORES } from './e2e/escritores'

// Proyectos de Playwright (#744). Con varios workers contra un único backend,
// un spec que escribe reprograma el recálculo del FIFO (#713) y deja el estado
// global en «en-curso»: `esperarRecalculo` de otro spec no llegaba a «ok» hasta
// agotar el tiempo, y los specs que leen Fiscal veían datos a medias.
//
// - `lectura`: todos los specs que no escriben, en paralelo.
// - `escritura-<spec>`: cada spec que escribe, en su propio proyecto y
//   encadenado al anterior (`dependencies`): corren de uno en uno y después de
//   `lectura` (salvo al pedir ficheros concretos, ver `acotado`). Si un proyecto falla, Playwright no ejecuta los siguientes de la
//   cadena; con `--no-deps` se lanzan sin ellos.
export function proyectosE2E(dispositivo: Project['use'], acotado = false): Project[] {
  const use = { ...dispositivo }
  const lectura: Project = {
    name: 'lectura', use,
    testIgnore: ESCRITORES.map(f => new RegExp(`/${f}\\.spec\\.ts$`)),
  }
  const escritura = ESCRITORES.map((f, i): Project => ({
    name: `escritura-${f}`, use,
    testMatch: new RegExp(`/${f}\\.spec\\.ts$`),
    // Con ficheros en la línea de órdenes Playwright ejecutaría igualmente todos los
    // proyectos de los que depende: se omiten para correr solo lo pedido.
    ...(acotado ? {} : { dependencies: [i === 0 ? 'lectura' : `escritura-${ESCRITORES[i - 1]}`] }),
  }))
  return [lectura, ...escritura]
}
