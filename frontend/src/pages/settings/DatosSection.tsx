import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { portfolioApi } from '../../api/portfolio'
import { Trash2, Zap, ArrowLeftRight, Layers, FileUp, Tag, Wallet, Coins, BarChart3, Wrench, AlertTriangle, HardDrive, Upload, Calculator, CalendarClock, type LucideIcon } from 'lucide-react'
import { useToast } from '../../hooks/useToast'
import { useRunFifoStream } from '../../hooks/useRunFifoStream'
import { T } from '../../utils/colors'
import { buttonClasses, fieldClasses, StatCard, Button, QueryError } from '../../components/ui'
import { SettingsCard } from './SettingsCard'
import { PlanGuardadoCard } from './PlanGuardadoCard'
import { formatNumber } from '../../utils/format'
import { BackupCard } from './backup/BackupCard'
import { AutoBackupCard } from './backup/AutoBackupCard'
import { ImportacionCard } from './ImportacionCard'
import { FifoRunPanel } from './FifoRunPanel'
import { healthCards, type HealthCard } from '../../utils/dataHealth'
import { failure } from '../../utils/queryFailure'
import { useRevertSnapshot } from './backup/useRevertSnapshot'
import { recalculoEnCurso } from '../../hooks/useRecalculo'
import { ALCANCE_BORRADO, ESPERA_RECALCULO, RESUMEN_BORRADO, SIN_DATOS_BORRADO } from './backup/textos'

const CONFIRM_WORD = 'CONFIRMAR'
const HEALTH_ICON: Record<HealthCard['key'], LucideIcon> = { size: HardDrive, import: Upload, fifo: Calculator, backup: CalendarClock }

export function DatosSection() {
  const queryClient = useQueryClient()
  const toast = useToast()
  const { revert } = useRevertSnapshot()
  const statsQ = useQuery({
    queryKey: ['settings-stats'],
    queryFn: portfolioApi.getStats,
    refetchInterval: 10000,
  })
  const { data: stats, isLoading: statsLoading } = statsQ
  const [clearingCache, setClearingCache] = useState(false)
  const [cacheResult, setCacheResult]     = useState<number | null>(null)
  const { state: fifoState, running: runningFifo, run: handleRunFifo } = useRunFifoStream()
  const [showResetConfirm, setShowResetConfirm] = useState(false)
  const [resetInput, setResetInput]       = useState('')
  const [resetting, setResetting]         = useState(false)

  async function handleClearCache() {
    setClearingCache(true)
    setCacheResult(null)
    try {
      const result = await portfolioApi.clearPriceCache()
      setCacheResult(result.deleted)
      queryClient.invalidateQueries({ queryKey: ['settings-stats'] })
    } catch (e) {
      toast.fail('No se pudo limpiar la caché', e)
    } finally {
      setClearingCache(false)
    }
  }

  async function handleReset() {
    if (resetInput !== CONFIRM_WORD) return
    setResetting(true)
    try {
      const { snapshotId } = await portfolioApi.resetAllData()
      await queryClient.invalidateQueries({ refetchType: 'all' })
      setShowResetConfirm(false)
      setResetInput('')
      // Igual que al restaurar (#453): el estado anterior queda guardado y se puede recuperar al momento.
      const enCurso = recalculoEnCurso(queryClient)
      toast.addToast({
        type: 'success', title: 'Datos borrados',
        message: snapshotId === null ? SIN_DATOS_BORRADO
          : enCurso ? `El estado anterior se ha guardado. ${ESPERA_RECALCULO}`
          : 'El estado anterior se ha guardado en Copias de seguridad.',
        action: snapshotId === null || enCurso ? undefined : { label: 'Deshacer', onClick: () => void revert(snapshotId) },
      })
    } catch (e) {
      toast.fail('No se pudieron borrar los datos', e)
    } finally {
      setResetting(false)
    }
  }

  // Estadísticas como StatCard compactas (#445), con su definición en la ayuda.
  const statCards: { label: string; value: number | undefined; color: string; icon: LucideIcon; help: string }[] = [
    { label: 'Transacciones',    value: stats?.transactions, color: T.brand,    icon: ArrowLeftRight, help: 'Operaciones guardadas, importadas o manuales.' },
    { label: 'Lotes FIFO',       value: stats?.fifoLots,     color: T.positive, icon: Layers,         help: 'Lotes de compra que calcula el motor FIFO, abiertos y cerrados.' },
    { label: 'Importaciones',    value: stats?.imports,      color: T.warning,  icon: FileUp,         help: 'Archivos CSV importados.' },
    { label: 'Precios en caché', value: stats?.priceCache,   color: T.info,     icon: Tag,            help: 'Precios históricos guardados para no volver a pedirlos.' },
    { label: 'Wallets',          value: stats?.wallets,      color: T.purple,   icon: Wallet,         help: 'Wallets configuradas, incluidas las del sistema.' },
    { label: 'Activos',          value: stats?.assets,       color: T.muted,    icon: Coins,          help: 'Activos con sus pares de precio configurados.' },
  ]

  // Salud (#454): tamaño y lo último hecho; lo que conviene revisar lleva su motivo.
  const health = stats ? healthCards(stats, new Date()) : []

  // Fallo de sus consultas (#498): se dice en la tarjeta, con Reintentar.
  const fallo = failure(statsQ)
  return (
    <div className="space-y-4 max-w-3xl">

      {/* Stats */}
      <SettingsCard index={0} icon={BarChart3} title="Estadísticas de la base de datos">
        {fallo && <QueryError what="las estadísticas" error={fallo.error} onRetry={fallo.retry} className="mb-3 rounded-xl border border-border" />}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {statCards.map((s, i) => (
            <StatCard key={s.label} compact title={s.label} icon={s.icon} color={s.color} delay={i * 40}
              value={s.value ?? 0} format={v => formatNumber(v, 0)} loading={statsLoading}
              help={<p>{s.help}</p>} helpLabel={`Qué cuenta ${s.label}`} />
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2" aria-label="Salud de los datos" role="group">
          {health.map((h, i) => (
            <StatCard key={h.key} compact title={h.label} icon={HEALTH_ICON[h.key]} color={h.warning ? T.warning : T.muted} delay={(i + 6) * 40}
              value={h.value} loading={statsLoading}
              chip={h.warning && <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-warning/12 text-warning-ink whitespace-nowrap">{h.warning}</span>}
              help={<p>{h.help}</p>} helpLabel={`Qué indica ${h.label}`} />
          ))}
        </div>
      </SettingsCard>

      {/* Copias de seguridad (#453) y automáticas (#454) */}
      <BackupCard index={1} />
      <AutoBackupCard index={2} />
      {/* Copia previa y recordatorio de Importar (#550) */}
      <ImportacionCard index={3} />
      {/* Plan de ventas de fin de año (#546) */}
      <PlanGuardadoCard index={4} />

      {/* Mantenimiento */}
      <SettingsCard index={5} icon={Wrench} title="Mantenimiento">
        <div className="space-y-2">

          {/* Limpiar caché */}
          <div className="flex items-center justify-between py-3 border-b border-border/50">
            <div>
              <p className="text-sm font-medium">Limpiar caché de precios</p>
              <p className="text-xs text-fg-subtle mt-0.5">Fuerza la reconsulta de precios históricos en el próximo FIFO.</p>
            </div>
            <div className="flex items-center gap-3">
              {cacheResult !== null && (
                <span className="text-xs text-positive">{cacheResult} entradas eliminadas</span>
              )}
              <Button onClick={handleClearCache} loading={clearingCache} icon={<Trash2 size={13} aria-hidden="true" />}>
                Limpiar
              </Button>
            </div>
          </div>

          {/* Re-ejecutar FIFO con progreso y resumen (#454) */}
          <div className="py-3 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium">Re-ejecutar motor FIFO</p>
                <p className="text-xs text-fg-subtle mt-0.5">Recalcula todos los lotes y plusvalías desde cero y compara con lo anterior.</p>
              </div>
              <Button onClick={() => void handleRunFifo()} loading={runningFifo} icon={<Zap size={13} aria-hidden="true" />}>
                {runningFifo ? 'Calculando...' : 'Ejecutar'}
              </Button>
            </div>
            <FifoRunPanel state={fifoState} />
          </div>

        </div>
      </SettingsCard>

      {/* Zona de peligro */}
      <SettingsCard index={6} icon={AlertTriangle} title="Zona de peligro" tone="danger">

        {!showResetConfirm ? (
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium">Borrar todos los datos</p>
              <p className="text-xs text-fg-subtle mt-0.5">
                {RESUMEN_BORRADO}
              </p>
            </div>
            <button type="button" onClick={() => setShowResetConfirm(true)}
              className="px-4 py-2 border border-negative/50 text-negative-ink hover:bg-negative/10 rounded-lg text-sm font-medium transition-colors">
              Borrar todos los datos
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="px-4 py-3 rounded-xl border border-negative/40 bg-negative/8 space-y-1">
              <p className="text-sm font-medium text-negative">Borrar todos los datos</p>
              <p className="text-xs text-fg-muted">
                {ALCANCE_BORRADO}
              </p>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs text-fg-muted">
                Escribe <span className="mono font-semibold text-negative">{CONFIRM_WORD}</span> para confirmar:
              </label>
              <input value={resetInput} onChange={e => setResetInput(e.target.value)}
                placeholder={CONFIRM_WORD}
                className={fieldClasses('md', false, 'py-2.5 mono border-negative/30 focus:border-negative')} />
            </div>
            <div className="flex items-center gap-2 justify-end">
              <button type="button" onClick={() => { setShowResetConfirm(false); setResetInput('') }}
                className="px-4 py-2 text-sm text-fg-muted hover:text-fg transition-colors">
                Cancelar
              </button>
              <button type="button" onClick={handleReset} disabled={resetInput !== CONFIRM_WORD || resetting}
                className={buttonClasses('danger', 'md')}>
                {resetting ? 'Borrando...' : 'Borrar todos los datos'}
              </button>
            </div>
          </div>
        )}
      </SettingsCard>
    </div>
  )
}
