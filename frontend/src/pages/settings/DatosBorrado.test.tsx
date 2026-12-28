import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { ToastProvider } from '../../components/Toast'
import { DatosSection } from './DatosSection'
import { ALCANCE_BORRADO, RESUMEN_BORRADO } from './backup/textos'

// «Borrar todos los datos» (#723) en Datos, con la API simulada por la caché de consultas.
const SNAPSHOT = { id: '00000000-0000-4000-8000-0000000000aa', created_at: '2026-01-02T03:04:05.000Z', schema: 40, counts: { transactions: 7 }, origen: 'borrado' }

function render(snapshots: unknown[]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  qc.setQueryData(['backup-snapshots'], snapshots)
  qc.setQueryData(['settings-stats'], { transactions: 7, fifoLots: 2, imports: 1, priceCache: 3, wallets: 4, assets: 5, dbSizeBytes: 1024, lastImportAt: null, lastFifoAt: null, lastBackupAt: null })
  qc.setQueryData(['recalculo'], { estado: 'ok' })
  return renderToStaticMarkup(<QueryClientProvider client={qc}><MemoryRouter><ToastProvider><DatosSection /></ToastProvider></MemoryRouter></QueryClientProvider>)
}

describe('Datos: borrado total (#723)', () => {
  it('con una copia previa guardada, ofrece «Volver al estado anterior» y dice que se guardó al borrar', () => {
    const html = render([SNAPSHOT])
    expect(html).toContain('Volver al estado anterior')
    expect(html).toContain('antes de borrar todos los datos, con 7 operaciones')
  })

  it('sin copia previa no hay botón de volver atrás', () => {
    expect(render([])).not.toContain('Volver al estado anterior')
  })

  it('la zona de peligro usa un solo verbo y no promete irreversibilidad', () => {
    const html = render([])
    expect(html).toContain('Borrar todos los datos')
    expect(html).not.toContain('Eliminar todos')
    expect(html).toContain('puedes volver atrás')
    expect(html).not.toMatch(/irreversible/i)
  })

  it('el texto de confirmación dice qué se borra, qué se conserva y qué no recupera Deshacer', () => {
    expect(ALCANCE_BORRADO).toContain('Se borran')
    expect(ALCANCE_BORRADO).toContain('Se conservan los ajustes, las alertas, las claves de servicio')
    expect(ALCANCE_BORRADO).toContain('se vuelven a calcular')
    expect(ALCANCE_BORRADO).toContain('conserva tus datos')
    expect(RESUMEN_BORRADO).toContain('Antes guarda una copia')
  })
})

// Copias previas (#864): lista con fecha, origen y recuento, y eliminar una o todas.
describe('Copias de seguridad: lista de copias previas (#864)', () => {
  const OTRA = { id: '00000000-0000-4000-8000-0000000000bb', created_at: '2025-12-01T03:04:05.000Z', schema: 40, counts: { transactions: 1 }, origen: 'zona-horaria' }
  const ANTIGUA = { id: '00000000-0000-4000-8000-0000000000cc', created_at: '2025-11-01T03:04:05.000Z', schema: 20, counts: {}, origen: null }

  it('con una sola copia, ofrece eliminarla y no hay lista ni «eliminar todas»', () => {
    const html = render([SNAPSHOT])
    expect(html).toContain('Eliminar la copia previa del')
    expect(html).not.toContain('Copias previas anteriores')
    expect(html).not.toContain('Eliminar todas las copias previas')
  })

  it('con varias, lista las demás con su origen y recuento y ofrece eliminar todas', () => {
    const html = render([SNAPSHOT, OTRA, ANTIGUA])
    expect(html).toContain('Copias previas anteriores')
    expect(html).toContain('Guardada antes de cambiar la zona horaria de una importación, con 1 operación.')
    expect(html).toContain('Guardada sin origen registrado, con 0 operaciones.')
    expect(html.match(/aria-label="Eliminar la copia previa del/g)).toHaveLength(3)
    expect(html).toContain('guardada antes de cambiar la zona horaria de una importación')
    expect(html).toContain('Eliminar todas las copias previas')
  })
})
