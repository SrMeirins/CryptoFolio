import { defineConfig, devices } from '@playwright/test'
import { puertoE2E } from './puertoE2E'
import { proyectosE2E } from './proyectosE2E'

// Prueba de humo de consola (#201): abre cada vista contra un backend real con
// datos sintéticos y falla ante cualquier error o aviso en la consola del
// navegador. Usa el servidor de desarrollo de Vite y no el build: en
// producción React no emite sus avisos (p. ej. claves repetidas en listas). El backend lo arranca el workflow de CI
// (o se apunta a uno con BACKEND_PROXY_HOST).
const isCI = !!process.env.CI
// Cada worktree usa su propio puerto (E2E_PORT, 4173 por defecto): ver puertoE2E.ts.
const PORT = puertoE2E(process.env.E2E_PORT)

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  retries: 0,
  reporter: [['list']],
  // CPU: sin esto Playwright usa nproc/2 (8 aqui) y cada worker levanta un
  // Chromium completo, hasta ~48 procesos. En local se acota a 2; en CI se
  // deja el valor por defecto.
  workers: isCI ? undefined : 2,
  fullyParallel: false,
  maxFailures: isCI ? undefined : 1,
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'retain-on-failure',
  },
  // Lectores en paralelo y, después, los specs que escriben, de uno en uno (#744): ver e2e/escritores.ts.
  projects: proyectosE2E(devices['Desktop Chrome'], process.argv.some(a => /\.spec\.ts/.test(a))),
  webServer: {
    command: `npx vite --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}`,
    timeout: 120_000,
    // Reutiliza el Vite si ya esta levantado; no arranca un segundo server en local.
    // Con E2E_PORT explicito no reutiliza: un puerto ocupado por otro Vite (de otro
    // worktree, con otro backend) debe fallar, no servir en silencio.
    reuseExistingServer: !isCI && !process.env.E2E_PORT,
  },
})
