import { expect, test, type Page } from '@playwright/test'

// Rendimiento del Dashboard (#740): activar o desactivar la privacidad llega al
// siguiente pintado en menos de 100 ms. Solo lectura: la privacidad vive en el
// almacenamiento del navegador de la prueba.
//
// Medida robusta: tras un calentamiento (el primer cambio compila y pinta en
// frío) se alterna la privacidad REPETICIONES veces y se compara la MEDIANA, no
// el peor caso: un pico aislado del recolector de basura o de otro proceso de
// la máquina no tumba la prueba. Con `vite` en modo desarrollo (React sin
// minificar, que es lo que usa esta suite) la mediana queda por debajo del límite con la cartera
// de demostración; el build de producción es más rápido (cifras en la PR).

const LIMITE_MS = 100
const CALENTAMIENTO = 3
const REPETICIONES = 9

/** Del clic al siguiente pintado: dos fotogramas, el segundo tras el pintado del primero. */
async function alternar(page: Page, nombre: 'Ocultar importes' | 'Mostrar importes'): Promise<number> {
  const boton = page.getByRole('button', { name: nombre })
  await expect(boton).toBeVisible()
  return boton.evaluate(async (el) => {
    const t0 = performance.now()
    ;(el as HTMLElement).click()
    await new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r())))
    return performance.now() - t0
  })
}

const mediana = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]

test('activar la privacidad pinta en menos de 100 ms (mediana) en el Dashboard', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  const grupo = page.getByTestId('kpi-cards')
  await grupo.waitFor({ timeout: 15_000 })
  await expect(grupo.locator('.skeleton')).toHaveCount(0, { timeout: 15_000 })

  for (let i = 0; i < CALENTAMIENTO; i++) {
    await alternar(page, 'Ocultar importes')
    await alternar(page, 'Mostrar importes')
  }

  const ocultar: number[] = []
  const mostrar: number[] = []
  for (let i = 0; i < REPETICIONES; i++) {
    ocultar.push(await alternar(page, 'Ocultar importes'))
    if (i === 0) await expect(grupo).toContainText('••••')
    mostrar.push(await alternar(page, 'Mostrar importes'))
  }
  console.log(`privacidad: ocultar ${mediana(ocultar).toFixed(1)} ms, mostrar ${mediana(mostrar).toFixed(1)} ms (medianas de ${REPETICIONES})`)
  expect(mediana(ocultar)).toBeLessThan(LIMITE_MS)
  expect(mediana(mostrar)).toBeLessThan(LIMITE_MS)
})
