import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { portfolioApi } from '../../api/portfolio'
import { Link } from 'react-router-dom'
import {
  Plus, Check, X, ExternalLink, Trash2, ChevronDown, Pencil, Wallet as WalletIcon, History as HistoryIcon,
} from 'lucide-react'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { CopyButton } from '../../components/CopyButton'
import { WALLET_TYPE_META, truncateAddress, hayPendientes } from './wallets/helpers'
import { DeleteWalletButton } from './wallets/DeleteWalletButton'
import { intentar } from './wallets/intentar'
import { SyncBadge } from './wallets/SyncBadge'
import { AvisoClaveRed } from './wallets/ClaveRed'
import { AddAddressForm } from './wallets/AddAddressForm'
import { AddWalletForm } from './wallets/AddWalletForm'
import { WalletEditPanel, type WalletEdit } from './wallets/WalletEditPanel'
import { CustodiaLinea } from '../fiscal/modelo721/CustodiaLinea'
import { useWalletValues } from '../../hooks/useWalletValues'
import { useSettingFeedback } from '../../hooks/useSettingFeedback'
import { useToast } from '../../hooks/useToast'
import { formatMoney, formatNumber } from '../../utils/format'
import { daysSince, formatAge } from '../../utils/portfolioLots'
import { alpha, ink } from '../../utils/colors'
import { cardClasses, buttonClasses, iconButtonClasses, fieldClasses, SectionHeader, EmptyState, Button, QueryError } from '../../components/ui'
import { explorerLink } from '../../utils/externalLink'
import { failure } from '../../utils/queryFailure'

export function WalletsSection() {
  const queryClient = useQueryClient()
  const [showAdd, setShowAdd]                     = useState(false)
  const [confirmDeleteId, setConfirmDeleteId]     = useState<string | null>(null)
  const [addressToDelete, setAddressToDelete]     = useState<{ walletId: string; addressId: string; title: string; message: string; label: string } | null>(null)
  const [showAddAddress, setShowAddAddress]       = useState<string | null>(null)
  const [editingAddressId, setEditingAddressId]   = useState<string | null>(null)
  const [editingAddressValue, setEditingAddressValue] = useState('')
  const [expandedNets, setExpandedNets]           = useState<Set<string>>(new Set())
  // Wallet en edición en el panel lateral (#448).
  const [editingWalletId, setEditingWalletId]     = useState<string | null>(null)
  const [syncingAddressId, setSyncingAddressId]   = useState<string | null>(null)

  // Mientras alguna dirección esté pendiente de su verificación automática, se refresca sola (#336).
  const walletsQ = useQuery({
    queryKey: ['wallets'],
    queryFn: portfolioApi.getWalletsFull,
    refetchInterval: q => (hayPendientes(q.state.data ?? []) ? 5_000 : false),
  })
  const { data: wallets = [] } = walletsQ
  const networksQ = useQuery({
    queryKey: ['networks'],
    queryFn: portfolioApi.getNetworks,
  })
  const { data: networks = [] } = networksQ

  const confirmTarget = wallets.find(w => w.id === confirmDeleteId)
  const editTarget = wallets.find(w => w.id === editingWalletId)

  // Resumen de cada wallet (#448): valor como en Portfolio, operaciones y última actividad.
  const { byWallet, currency } = useWalletValues()
  const usageQ = useQuery({ queryKey: ['wallet-summary'], queryFn: portfolioApi.getWalletSummary })
  const { data: usage = [] } = usageQ
  // Fallo (#498): sin la lista no se sabe si hay wallets; se dice antes que el vacío.
  const fallo = failure(walletsQ, networksQ, usageQ)
  const usageOf = (id: string) => usage.find(u => u.wallet_id === id)
  const { confirm } = useSettingFeedback()
  const toast = useToast()
  // Destino del foco tras borrar una wallet (#711).
  const newWalletRef = useRef<HTMLButtonElement>(null)

  async function handleCreateWallet(data: Record<string, unknown>) {
    await portfolioApi.createWallet(data)
    queryClient.invalidateQueries({ queryKey: ['wallets'] })
    setShowAdd(false)
  }

  async function handleSaveWallet(id: string, edit: WalletEdit, previous?: WalletEdit) {
    await portfolioApi.updateWallet(id, edit)
    await queryClient.invalidateQueries({ queryKey: ['wallets'] })
    // Nombre y color salen también en Portfolio, Historial y los gráficos.
    void queryClient.invalidateQueries({ queryKey: ['fifo-lots'] })
    if (previous) confirm(`wallet-${id}`, `Wallet ${edit.name}`, () => void handleSaveWallet(id, previous))
  }

  // Las acciones avisan si fallan (#711). Los borrados cierran el diálogo antes
  // de llamar, para que no quede mudo ni se pueda confirmar dos veces.
  const refreshWallets = () => void queryClient.invalidateQueries({ queryKey: ['wallets'] })

  // Tras un borrado desaparece el botón que tenía el foco: se lleva a otro
  // estable en lugar de dejarlo en el documento. Si falla, se queda donde estaba.
  async function handleDeleteWallet(id: string) {
    setConfirmDeleteId(null)
    const ok = await intentar(toast.fail, 'No se pudo borrar la wallet', () => portfolioApi.deleteWallet(id))
    if (ok) newWalletRef.current?.focus()
    refreshWallets()
    // Si el recuento estaba atrasado, la tarjeta y el botón se ponen al día.
    void queryClient.invalidateQueries({ queryKey: ['wallet-summary'] })
  }

  async function handleAddAddress(walletId: string, data: Record<string, unknown>) {
    const ok = await intentar(toast.fail, 'No se pudo añadir la red', () => portfolioApi.createAddress(walletId, data))
    // También si falla: la wallet puede haberse borrado.
    refreshWallets()
    if (ok) setShowAddAddress(null)
  }

  async function handleSaveAddress(walletId: string, addressId: string) {
    const ok = await intentar(toast.fail, 'No se pudo guardar la dirección',
      () => portfolioApi.updateAddress(walletId, addressId, { address: editingAddressValue || null }))
    refreshWallets()
    if (ok) setEditingAddressId(null)
  }

  async function handleDeleteAddress(walletId: string, addressId: string) {
    setAddressToDelete(null)
    const ok = await intentar(toast.fail, 'No se pudo borrar la dirección', () => portfolioApi.deleteAddress(walletId, addressId))
    // Con el formulario de alta abierto no está «Añadir red blockchain».
    if (ok) (document.getElementById(`add-network-${walletId}`) ?? newWalletRef.current)?.focus()
    refreshWallets()
  }

  async function handleSyncAddress(walletId: string, addressId: string) {
    setSyncingAddressId(addressId)
    await intentar(toast.fail, 'No se pudo verificar la dirección', () => portfolioApi.syncAddress(walletId, addressId))
    refreshWallets()
    setSyncingAddressId(null)
  }

  function toggleNets(walletId: string) {
    setExpandedNets(prev => {
      const next = new Set(prev)
      next.has(walletId) ? next.delete(walletId) : next.add(walletId)
      return next
    })
  }

  const userWallets   = wallets.filter(w => !w.is_system)
  const systemWallets = wallets.filter(w => w.is_system)

  return (
    <div className="space-y-4">
      <SectionHeader title="Wallets" subtitle="Gestiona tus wallets y direcciones blockchain."
        actions={<button type="button" ref={newWalletRef} onClick={() => setShowAdd(true)} className={buttonClasses('primary', 'md', 'flex')}>
          <Plus size={14} aria-hidden="true" /> Nueva wallet
        </button>} />

      {showAdd && (
        <AddWalletForm
          onSave={handleCreateWallet}
          onCancel={() => setShowAdd(false)}
        />
      )}

      {/* Wallets de usuario */}
      {fallo ? (
        <QueryError what="tus wallets" error={fallo.error} onRetry={fallo.retry} className="rounded-xl border border-border" />
      ) : userWallets.length === 0 && !showAdd ? (
        <EmptyState className="rounded-xl border border-dashed border-border" icon={<WalletIcon size={28} />}
          title="No tienes wallets propias configuradas"
          description={`Solo hacen falta si retiras a wallets frías: así los traspasos no cuentan como ventas.${systemWallets.length > 0 ? ' Las wallets del sistema (una por cuenta de exchange, como Binance Spot) las crea la app sola para repartir tus operaciones: no se editan y salen más abajo.' : ''}`}
          action={<Button size="sm" onClick={() => setShowAdd(true)}>Crear wallet propia</Button>} />
      ) : (
        <div className="space-y-3">
          {userWallets.map(wallet => {
            const TypeMeta = WALLET_TYPE_META[wallet.type] ?? WALLET_TYPE_META.exchange
            const TypeIcon = TypeMeta.icon
            const netsExpanded = expandedNets.has(wallet.id)
            const value = byWallet.get(wallet.id)?.value
            const use = usageOf(wallet.id)
            const lastDays = use?.last_activity ? daysSince(Date.parse(use.last_activity)) : null

            return (
              <div key={wallet.id} role="region" aria-label={`Wallet ${wallet.name}`} className={cardClasses('none', 'overflow-hidden')}
                style={{ borderLeftColor: wallet.color, borderLeftWidth: 3 }}>
                {/* Cabecera wallet */}
                <div className="flex items-center gap-3 px-4 py-3">
                  <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                    style={{ backgroundColor: `${alpha(wallet.color, 13)}` }}>
                    <TypeIcon size={15} style={{ color: ink(wallet.color) }} />
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-sm">{wallet.name}</span>
                      {wallet.is_default && (
                        <span className="text-xs px-1.5 py-0.5 rounded-lg bg-warning/15 text-warning-ink font-bold">DEFAULT</span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 mt-0.5 text-xs text-fg-subtle flex-wrap">
                      <span>{TypeMeta.label}</span>
                      {wallet.notes && <span className="truncate">· {wallet.notes}</span>}
                    </div>
                  </div>

                  {/* Resumen (#448): valor como en Portfolio, operaciones y última actividad */}
                  <dl className="hidden sm:grid grid-cols-3 gap-x-5 text-right shrink-0">
                    <div><dt className="text-[10px] uppercase tracking-wider text-fg-subtle">Valor</dt>
                      <dd className="mono tabular-nums text-sm font-semibold">{value !== undefined ? formatMoney(value, currency) : '—'}</dd></div>
                    <div><dt className="text-[10px] uppercase tracking-wider text-fg-subtle">Operaciones</dt>
                      <dd className="mono tabular-nums text-sm">{formatNumber(use?.operations ?? 0, 0)}</dd></div>
                    <div><dt className="text-[10px] uppercase tracking-wider text-fg-subtle">Última</dt>
                      <dd className="text-sm">{lastDays === null ? '—' : formatAge(lastDays)}</dd></div>
                  </dl>

                  <div className="flex items-center gap-1 shrink-0">
                    <button type="button" onClick={() => setEditingWalletId(wallet.id)} aria-label={`Editar ${wallet.name}`}
                      className={iconButtonClasses('md')}>
                      <Pencil size={13} aria-hidden="true" />
                    </button>
                    <DeleteWalletButton name={wallet.name} operations={use?.operations ?? 0}
                      onDelete={() => setConfirmDeleteId(wallet.id)}
                      onBlocked={motivo => toast.info(`No se puede borrar «${wallet.name}»`, motivo)} />
                    <button type="button" onClick={() => toggleNets(wallet.id)} aria-expanded={netsExpanded}
                      aria-label={netsExpanded ? 'Contraer redes' : 'Expandir redes'}
                      className={iconButtonClasses('md')}>
                      <ChevronDown size={13} className={`transition-transform ${netsExpanded ? 'rotate-180' : ''}`} />
                    </button>
                  </div>
                </div>

                {/* Custodia para el 721 (#545): solo las wallets de exchange. */}
                {wallet.type === 'exchange' && <div className="px-4 pb-2 -mt-1"><CustodiaLinea wallet={wallet} /></div>}

                <div className="flex items-center gap-4 px-4 pb-3 -mt-1 text-xs">
                  <Link to={`/portfolio?wallet=${wallet.id}`} className="inline-flex items-center gap-1 text-brand-ink hover:underline rounded-md focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
                    <WalletIcon size={11} aria-hidden="true" /> Ver en Portfolio
                  </Link>
                  <Link to={`/history?wallet=${wallet.id}`} className="inline-flex items-center gap-1 text-brand-ink hover:underline rounded-md focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
                    <HistoryIcon size={11} aria-hidden="true" /> Ver sus operaciones
                  </Link>
                </div>

                {/* Panel de redes / direcciones */}
                {netsExpanded && (
                  <div className="border-t border-border bg-background-tertiary/20 px-4 py-3 space-y-2">
                    {wallet.addresses.length === 0 && !showAddAddress && (
                      <p className="text-xs text-fg-subtle">Sin redes blockchain configuradas.</p>
                    )}
                    {wallet.addresses.map(addr => {
                      const isEditingAddr = editingAddressId === addr.id
                      const netLabel = addr.network_name ?? addr.custom_network ?? '—'
                      const explorerHref = explorerLink(addr.explorer_url, '{address}', addr.address)

                      return (
                        <div key={addr.id} className="flex items-center gap-2 group/addr py-1">
                          <span className="text-xs mono px-2 py-0.5 rounded-lg bg-background-card text-fg-muted shrink-0 w-24 truncate">
                            {netLabel}
                          </span>
                          {isEditingAddr ? (
                            <div className="flex-1 flex items-center gap-1">
                              <input value={editingAddressValue}
                                onChange={e => setEditingAddressValue(e.target.value)}
                                className={fieldClasses('sm', false, 'flex-1 bg-background-card px-2 py-1 mono')}
                                placeholder="Dirección pública..."
                                onKeyDown={e => e.key === 'Enter' && handleSaveAddress(wallet.id, addr.id)} />
                              <button type="button" onClick={() => handleSaveAddress(wallet.id, addr.id)} aria-label="Guardar dirección"
                                className={iconButtonClasses('sm', false, '', 'positive')}><Check size={11} /></button>
                              <button type="button" onClick={() => setEditingAddressId(null)} aria-label="Cancelar"
                                className={iconButtonClasses('sm')}><X size={11} /></button>
                            </div>
                          ) : (
                            <div className="flex-1 flex items-center gap-1 min-w-0">
                              {addr.address
                                ? <>
                                    <span className="text-xs font-mono text-fg-subtle truncate">{truncateAddress(addr.address)}</span>
                                    <CopyButton text={addr.address} title="Copiar dirección" className="p-1" />
                                    {explorerHref && (
                                      <a href={explorerHref} target="_blank" rel="noopener noreferrer"
                                        className="p-1 text-fg-subtle hover:text-brand transition-colors">
                                        <ExternalLink size={11} />
                                      </a>
                                    )}
                                  </>
                                : <span className="text-xs text-fg-subtle">Sin dirección</span>
                              }
                            </div>
                          )}
                          {!isEditingAddr && addr.address && <AvisoClaveRed red={addr.network_name} />}
                          {!isEditingAddr && addr.address && (
                            <SyncBadge
                              addr={addr}
                              syncing={syncingAddressId === addr.id}
                              onSync={() => handleSyncAddress(wallet.id, addr.id)}
                            />
                          )}
                          {!isEditingAddr && (
                            // Ocultas en reposo, pero visibles con hover, con foco dentro de la
                            // fila y siempre en pantallas táctiles, donde no hay hover.
                            <div className="flex items-center gap-0.5 opacity-0 group-hover/addr:opacity-100 group-focus-within/addr:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity">
                              <button type="button" onClick={() => { setEditingAddressId(addr.id); setEditingAddressValue(addr.address ?? '') }}
                                className="p-1 text-fg-subtle hover:text-fg text-xs rounded-lg transition-colors">Editar</button>
                              <button type="button" aria-label={addr.address ? `Borrar la dirección de ${netLabel}` : `Borrar la red ${netLabel}`}
                                onClick={() => setAddressToDelete({
                                  walletId: wallet.id, addressId: addr.id,
                                  title: addr.address ? 'Borrar dirección' : 'Borrar red',
                                  message: addr.address
                                    ? `¿Borrar la dirección ${truncateAddress(addr.address)} (${netLabel}) de «${wallet.name}»? Se borra también su historial de verificaciones.`
                                    : `¿Borrar la red ${netLabel} de «${wallet.name}»?`,
                                  label: addr.address ? `Borrar la dirección de ${netLabel}` : `Borrar la red ${netLabel}`,
                                })}
                                className={iconButtonClasses('sm', false, '', 'danger')}>
                                <Trash2 size={11} />
                              </button>
                            </div>
                          )}
                        </div>
                      )
                    })}

                    {showAddAddress === wallet.id ? (
                      <AddAddressForm
                        networks={networks}
                        onSave={data => handleAddAddress(wallet.id, data)}
                        onCancel={() => setShowAddAddress(null)}
                      />
                    ) : (
                      <button type="button" id={`add-network-${wallet.id}`} onClick={() => setShowAddAddress(wallet.id)}
                        className="flex items-center gap-1.5 text-xs text-fg-subtle hover:text-brand transition-colors mt-1">
                        <Plus size={11} /> Añadir red blockchain
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Wallets del sistema */}
      {systemWallets.length > 0 && (
        <details className="group">
          <summary className="text-xs text-fg-subtle hover:text-fg-muted cursor-pointer list-none flex items-center gap-1.5 py-1">
            <ChevronDown size={11} className="transition-transform group-open:rotate-180" />
            {systemWallets.length} wallets del sistema
          </summary>
          <div className="mt-2 space-y-2">
            {systemWallets.map(w => (
              <div key={w.id} role="group" aria-label={`Wallet del sistema ${w.name}`} className="px-4 py-2.5 rounded-xl border border-border bg-background-card/50 space-y-1">
                <div className="flex items-center gap-3">
                  <div className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: w.color }} />
                  <span className="text-sm text-fg-muted">{w.name}</span>
                  <span className="text-xs text-fg-subtle ml-auto">Sistema</span>
                </div>
                {/* Las subcuentas nativas de los exchanges también llevan su custodia del 721 (#545). */}
                {w.type === 'exchange' && <div className="pl-5"><CustodiaLinea wallet={w} /></div>}
              </div>
            ))}
          </div>
        </details>
      )}

      {editTarget && (
        <WalletEditPanel wallet={editTarget} onClose={() => setEditingWalletId(null)}
          onSave={edit => handleSaveWallet(editTarget.id, edit,
            { name: editTarget.name, type: editTarget.type, color: editTarget.color, notes: editTarget.notes })} />
      )}

      {confirmTarget && (
        <ConfirmDialog
          title="Borrar wallet"
          message={`¿Borrar «${confirmTarget.name}»? Se borran también sus redes, direcciones e historial de verificaciones.`}
          confirmLabel={`Borrar la wallet ${confirmTarget.name}`}
          danger
          onConfirm={() => handleDeleteWallet(confirmDeleteId!)}
          onCancel={() => setConfirmDeleteId(null)}
        />
      )}

      {addressToDelete && (
        <ConfirmDialog
          title={addressToDelete.title}
          message={addressToDelete.message}
          confirmLabel={addressToDelete.label}
          danger
          onConfirm={() => handleDeleteAddress(addressToDelete.walletId, addressToDelete.addressId)}
          onCancel={() => setAddressToDelete(null)}
        />
      )}
    </div>
  )
}
