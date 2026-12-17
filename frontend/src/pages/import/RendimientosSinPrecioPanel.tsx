import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Check, Tag } from 'lucide-react'
import { portfolioApi, type RendimientoSinPrecio } from '../../api/portfolio'
import { useToast } from '../../hooks/useToast'
import { OP_META } from '../../constants/operations'
import { cardClasses, fieldClasses, Button, Hint } from '../../components/ui'
import { formatNumber, formatPrice } from '../../utils/format'
import { invalidateFifoResultQueries, invalidateTransactionQueries } from '../../utils/queryInvalidation'
import { precioInvalido, preciosValidos } from './rendimientosSinPrecio'

// Rendimientos sin precio (#707): staking, airdrops y demás rentas en especie
// que llegaron sin precio y para los que no hay precio de mercado. Fiscal no
// los suma; aquí se indica su precio (0 es un precio válido). No bloquea la importación.
export function RendimientosSinPrecioPanel({ rendimientos }: { rendimientos: RendimientoSinPrecio[] }) {
  const queryClient = useQueryClient()
  const toast       = useToast()
  const [precios, setPrecios] = useState<Record<string, number | null>>({})
  const [saving, setSaving]   = useState(false)

  const updates = preciosValidos(rendimientos, precios)
  const n = rendimientos.length
  const conSugerencia = rendimientos.some(r => r.historicalPrice != null)
  const hayErrores = rendimientos.some(r => precioInvalido(precios[r.id]))

  async function handleSave() {
    if (updates.length === 0) return
    setSaving(true)
    try {
      await portfolioApi.bulkSetCosts(updates)
      queryClient.invalidateQueries({ queryKey: ['rendimientos-sin-precio'] })
      invalidateTransactionQueries(queryClient)
      for (const key of ['fiscal-events', 'fiscal-carryforward', 'fiscal-overview', 'fiscal-years', 'fiscal-monthly', 'fiscal-breakdown',
        'fiscal-721', 'fiscal-plan', 'notifications']) {
        queryClient.invalidateQueries({ queryKey: [key] })
      }
      await invalidateFifoResultQueries(queryClient)
      toast.success('Precios guardados', `${updates.length} rendimiento${updates.length > 1 ? 's' : ''} con precio. Fiscal ya los suma.`)
      setPrecios({})
    } catch (e) {
      toast.fail('No se pudo guardar', e)
    } finally {
      setSaving(false)
    }
  }

  return (
    <section aria-labelledby="rendimientos-sin-precio" className={cardClasses('md', 'border-warning/40 bg-warning/5')}>
      <div className="flex items-start gap-3 mb-4">
        <div className="w-8 h-8 rounded-xl bg-warning/15 flex items-center justify-center shrink-0">
          <Tag size={16} className="text-warning" aria-hidden="true" />
        </div>
        <div className="flex-1">
          <h2 id="rendimientos-sin-precio" className="font-semibold text-sm text-fg">
            Precios pendientes: rendimientos sin precio
          </h2>
          <p className="text-sm text-fg-muted mt-1 leading-relaxed">
            {n === 1 ? 'Un rendimiento no tiene' : `${n} rendimientos no tienen`} precio guardado
            {conSugerencia ? '. Donde hay precio de mercado de esa fecha se ofrece como sugerencia.' : ' y no hay precio de mercado de esa fecha.'}
            {' '}Fiscal no {n === 1 ? 'lo suma' : 'los suma'} hasta que indiques el precio por unidad al {n === 1 ? 'recibirlo' : 'recibirlos'}; 0 también vale.
          </p>
        </div>
      </div>

      <ul className="space-y-2 mb-4">
        {rendimientos.map(r => {
          const precio = precios[r.id]
          const fecha  = new Date(r.timestamp).toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' })
          const tipo   = OP_META[r.operation_type]?.label ?? r.operation_type
          const etiqueta = `Precio en euros por unidad de ${r.asset} del ${fecha}`
          const invalido = precioInvalido(precio)
          const errorId = `precio-error-${r.id}`
          return (
            <li key={r.id} data-rendimiento-sin-precio className="p-3 rounded-xl border border-warning/20 bg-background-card">
              <div className="flex items-center gap-2 mb-2 flex-wrap">
                <span className="font-bold mono text-sm text-fg">{r.asset}</span>
                <span className="text-sm text-fg-muted mono">{formatNumber(parseFloat(r.amount), 6)}</span>
                <span className="text-fg-subtle" aria-hidden="true">·</span>
                <span className="text-sm text-fg-subtle">{tipo}, {fecha}</span>
                <span className="text-sm text-fg-subtle ml-auto">{r.wallet_name}</span>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <input
                  type="number"
                  step="any"
                  min="0"
                  inputMode="decimal"
                  aria-label={etiqueta}
                  aria-invalid={invalido || undefined}
                  aria-describedby={invalido ? errorId : undefined}
                  placeholder="Precio EUR/unidad al recibir"
                  value={precio ?? ''}
                  onChange={e => setPrecios(prev => ({ ...prev, [r.id]: e.target.value ? parseFloat(e.target.value) : null }))}
                  className={fieldClasses('md', invalido, 'flex-1 min-w-40 bg-background-primary py-1.5 mono')}
                />
                {r.historicalPrice != null && (
                  <Hint label="Precio de mercado en esa fecha: compruébalo antes de guardarlo.">
                    <button
                      type="button"
                      onClick={() => setPrecios(prev => ({ ...prev, [r.id]: r.historicalPrice }))}
                      className="text-sm px-3 py-1.5 bg-brand/10 hover:bg-brand/20 border border-brand/30 text-brand-ink rounded-lg transition-colors whitespace-nowrap"
                    >
                      {formatPrice(r.historicalPrice)} (mercado)
                    </button>
                  </Hint>
                )}
              </div>
              {invalido && <p id={errorId} className="mt-1 text-sm text-negative">El precio debe ser mayor o igual que 0</p>}
            </li>
          )
        })}
      </ul>

      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-fg-subtle">
          {hayErrores ? 'Corrige los precios negativos para guardar'
            : updates.length === 0 ? 'Indica al menos un precio para guardar' : `${updates.length} de ${n} con precio`}
        </p>
        <Button variant="primary" onClick={handleSave} disabled={updates.length === 0 || hayErrores} loading={saving} icon={<Check size={13} aria-hidden="true" />}>
          {saving ? 'Guardando...' : 'Guardar precios'}
        </Button>
      </div>
    </section>
  )
}
