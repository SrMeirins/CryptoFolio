import { useId, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { portfolioApi } from '../../../api/portfolio'
import { Switch } from '../../../components/ui/Switch'
import { useToast } from '../../../hooks/useToast'
import { invalidateTransactionQueries } from '../../../utils/queryInvalidation'
import type { Operacion } from '../../../utils/operacionesTabla'
import { textoNoComputable } from './textoNoComputable'

// Pérdida no computable (#708, art. 33.5 LIRPF): la nota de la operación y,
// en una pérdida (LOST), el interruptor «Pérdida justificada» que la hace computar.

export function PerdidaNoComputable({ op }: { op: Operacion }) {
  const texto = textoNoComputable(op)
  const esPerdida = op.tipo === 'LOST' && (op.noComputable || op.perdidaJustificada)
  if (!texto && !esPerdida) return null
  return (
    <div className="space-y-1.5">
      {texto && <p className="text-[11px] text-fg-muted">{texto}</p>}
      {esPerdida && op.txId && <InterruptorJustificada txId={op.txId} activo={op.activoTransmitido} justificada={!!op.perdidaJustificada} />}
    </div>
  )
}

function InterruptorJustificada({ txId, activo, justificada }: { txId: string; activo: string; justificada: boolean }) {
  const id = useId()
  const [guardando, setGuardando] = useState(false)
  const queryClient = useQueryClient()
  const toast = useToast()
  const cambiar = async (valor: boolean) => {
    setGuardando(true)
    try {
      const r = await portfolioApi.setPerdidaJustificada(txId, valor)
      if (!r.success) { toast.error('No se pudo guardar', r.fifoError); return }
      invalidateTransactionQueries(queryClient)
      await queryClient.invalidateQueries({ predicate: q => String(q.queryKey[0]).startsWith('fiscal-') })
      toast.success(valor ? 'Pérdida justificada: ya computa' : 'Pérdida sin justificar: ya no computa')
    } catch (e) {
      toast.fail('No se pudo guardar', e)
    } finally {
      setGuardando(false)
    }
  }
  return (
    <div className="flex items-start gap-2">
      <Switch id={id} checked={justificada} disabled={guardando} onChange={v => void cambiar(v)} describedBy={`${id}-pista`} />
      <span className="text-[11px] leading-5">
        <label htmlFor={id} className="text-fg cursor-pointer">Pérdida justificada</label>
        <span id={`${id}-pista`} className="block text-fg-subtle">
          Márcala si puedes acreditar la pérdida de {activo} (robo denunciado, exchange insolvente): entonces resta como pérdida patrimonial.
        </span>
      </span>
    </div>
  )
}
