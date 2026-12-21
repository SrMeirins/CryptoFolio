import { useState, useEffect, useRef } from 'react'
import { Trash2, PenLine, PanelRightOpen, ArrowRight, ArrowLeftRight } from 'lucide-react'
import type { Transaction } from '../../api/portfolio'
import { CryptoIcon } from '../../components/CryptoIcon'
import { formatMoney, formatAmount, type Currency } from '../../utils/format'
import { opMetaOf, type OpLike } from '../../constants/operations'
import { ESPERA_BORRADO, fmtDate, calcEurValue, parDeActivos, formatPriceLine, toDisplayAmount, valuationHint, rowFlowSign, walletFlow, fiatSideNote, traspasoNote } from './helpers'
import { T, alpha, ink } from '../../utils/colors'
import { iconButtonClasses, Hint, TextTooltip } from '../../components/ui'
import { DeleteConfirm } from './DeleteConfirm'
import { FeeCell } from './FeeCell'
import { BalanceCell } from './balance/BalanceCell'
import type { ColumnaHistorial } from '../../utils/historialColumnas'

function Highlight({ text, query }: { text: string; query: string }) {
  if (!query.trim()) return <>{text}</>
  const idx = text.toLowerCase().indexOf(query.toLowerCase())
  if (idx === -1) return <>{text}</>
  return (
    <>
      {text.slice(0, idx)}
      <mark className="bg-warning/30 text-fg rounded-lg px-0.5">{text.slice(idx, idx + query.length)}</mark>
      {text.slice(idx + query.length)}
    </>
  )
}

/** Importe con su marca de estimación (≈) o «—» sin precio, con el motivo como texto accesible (#346). */
function ValuedAmount({ value, hint, currency, className, tabIndex }: {
  value: number | null; hint: string | null; currency: Currency; className: string; tabIndex?: number
}) {
  if (value == null) {
    return (
      <span className="text-fg-subtle text-xs"><TextTooltip label="Sin precio" tip={hint} tabIndex={tabIndex}><span aria-hidden="true">—</span>{hint && <span className="sr-only">{hint}</span>}</TextTooltip></span>
    )
  }
  return (
    <span className={className}><TextTooltip label="Importe estimado" tip={hint} tabIndex={tabIndex}>{hint && <span aria-hidden="true">≈ </span>}{formatMoney(value, currency)}
      {hint && <span className="sr-only"> ({hint})</span>}</TextTooltip></span>
  )
}

/** Igualdad sin distinguir mayúsculas ni espacios, para no repetir el nombre de la wallet. */
const normaliza = (t: string) => t.replace(/\s+/g, '').toLowerCase()
const mismoTexto = (a: string, b: string) => normaliza(a) === normaliza(b)

function OpChip({ tx }: { tx: OpLike }) {
  const meta = opMetaOf(tx)
  return (
    <span
      className="inline-flex items-center font-semibold rounded-lg text-xs px-1.5 py-0.5 whitespace-nowrap shrink-0"
      // ink(): mismo tono con la luminosidad acotada para cumplir 4,5:1 en ambos temas (#351).
      style={{ backgroundColor: `${alpha(meta.color, 13)}`, color: ink(meta.color) }}
    >
      {meta.label}
    </span>
  )
}

export function TxRow({
  tx, onDelete, onEdit, onOpen, onPrefetch, isDeleting, searchTerm, currency, selected = false, balance, rowIndex, tabbable = true, onActivate, walletId, columnas = ['cantidad', 'valor', 'fee', 'wallet'], mostrarFecha = true, recalculando = false,
}: {
  tx: Transaction
  currency: Currency
  /** Columnas opcionales visibles (#554); Fecha, Tipo y Activo van siempre. */
  columnas?: readonly ColumnaHistorial[]
  /** Con la fila bajo la cabecera de su día (#554) solo se muestra la hora. */
  mostrarFecha?: boolean
  /** Wallet filtrada (#395): da el sentido de las operaciones entre wallets. */
  walletId?: string
  /** Su detalle está abierto en el panel (#373); visible al cargar si viene de un enlace (#237). */
  selected?: boolean
  /** Saldo del activo filtrado tras la operación (#380); sin él no hay columna. */
  balance?: { asset: string; value: { balance: number; missing: number | null } | undefined }
  /** Foco itinerante de la tabla (#382): posición, si es la fila activa y aviso al enfocarla. */
  rowIndex?: number
  tabbable?: boolean
  onActivate?: (id: string) => void
  /** Abre el panel de detalle (#373). */
  onOpen: (id: string) => void
  /** Precarga el detalle al pasar el ratón o el foco (#373). */
  onPrefetch: (id: string) => void
  onDelete: (id: string) => void
  onEdit:   (tx: Transaction) => void
  isDeleting: boolean
  /** Con un recálculo en curso no se puede borrar (#713). */
  recalculando?: boolean
  searchTerm: string
}) {
  const rowRef = useRef<HTMLTableRowElement>(null)
  // Mantiene visible la fila cuyo detalle está abierto (enlace o Anterior/Siguiente).
  useEffect(() => { if (selected) rowRef.current?.scrollIntoView({ block: 'nearest' }) }, [selected])
  const [confirmDelete, setConfirmDelete] = useState(false)
  const deleteRef = useRef<HTMLButtonElement>(null)
  function cancelDelete() {
    setConfirmDelete(false)
    // Devuelve el foco al botón de origen cuando vuelve a existir.
    requestAnimationFrame(() => deleteRef.current?.focus())
  }

  const meta   = opMetaOf(tx)
  const sign = rowFlowSign(tx, walletId)
  const sideNote = fiatSideNote(tx)
  const traspaso = traspasoNote(tx)
  const flow = walletFlow(tx, walletId)
  const amountColor = sign === '+' ? 'text-positive' : sign === '−' && meta.group === 'sell' ? 'text-negative' : 'text-fg'

  const { date, time } = fmtDate(tx.timestamp)
  // Valor en la moneda de visualización, con el tipo de la fecha de la operación (#177).
  const eurValue = toDisplayAmount(calcEurValue(tx), tx, currency)
  const priceLine = formatPriceLine(tx)
  const par = parDeActivos(tx)
  const ver = (c: ColumnaHistorial) => columnas.includes(c)
  const valueHint = valuationHint(tx.value_source)

  return (
    <>
      <tr
        ref={rowRef}
        className={`group border-b border-border/40 transition-colors cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand ${selected ? 'bg-background-tertiary/50' : ''}`}
        style={{ backgroundColor: selected ? undefined : meta.rowBg }}
        aria-current={selected ? 'true' : undefined}
        data-row-index={rowIndex}
        tabIndex={rowIndex === undefined ? undefined : tabbable ? 0 : -1}
        onClick={() => onOpen(tx.id)}
        onMouseEnter={() => onPrefetch(tx.id)}
        onFocus={() => { onPrefetch(tx.id); onActivate?.(tx.id) }}
        onKeyDown={e => { if (e.key === 'Enter' && e.target === e.currentTarget) { e.preventDefault(); onOpen(tx.id) } }}
      >
        {/* Fecha */}
        <td className="px-4 py-2.5 whitespace-nowrap align-middle">
          {mostrarFecha && <div className="text-xs font-medium text-fg">{date}</div>}
          <div className={mostrarFecha ? 'text-xs text-fg-subtle mono' : 'text-xs font-medium text-fg mono'}>{time}</div>
        </td>

        {/* Tipo */}
        <td className="px-3 py-2.5 align-middle">
          <div className="flex items-center gap-1.5">
            <OpChip tx={tx} />
            {tx.manually_added && (
              <span className="text-xs px-1 py-0.5 rounded-lg bg-brand/15 text-brand-ink font-bold shrink-0"><TextTooltip label="Añadida manualmente" tip="Añadida manualmente" tabIndex={tabbable ? undefined : -1}><span aria-hidden="true">M</span><span className="sr-only">Añadida manualmente</span></TextTooltip></span>
            )}
            {tx.original_import && (
              <span className="text-xs px-1 py-0.5 rounded-lg bg-warning/15 text-warning-ink font-bold shrink-0"><TextTooltip label="Editada a mano" tip="Importada y editada a mano" tabIndex={tabbable ? undefined : -1}><span aria-hidden="true">E</span><span className="sr-only">Importada y editada a mano</span></TextTooltip></span>
            )}
          </div>
          {/* Registrada al revés por el exchange (#416) o punta de un traspaso (#693): qué es en realidad. */}
          {sideNote && <div className="text-[11px] text-fg-subtle mt-0.5">{sideNote}</div>}
          {/* Punta de un traspaso registrado (#693): pastilla con la otra wallet. */}
          {traspaso && (
            <span className="inline-flex items-center gap-1 mt-0.5 max-w-full text-xs px-1.5 py-0.5 rounded-lg bg-brand/15 text-brand-ink font-semibold whitespace-nowrap">
              <ArrowLeftRight size={11} aria-hidden="true" className="shrink-0" /><span className="truncate">{traspaso}</span>
            </span>
          )}
        </td>

        {/* Activo y su par (#554) */}
        <td className="px-3 py-2.5 align-middle">
          <div className="flex items-center gap-2 min-w-0">
            <CryptoIcon symbol={tx.asset} size={26} />
            <div className="min-w-0">
              <div className="font-bold mono text-sm text-fg truncate">
                <Highlight text={tx.asset} query={searchTerm} />
              </div>
              {par && <div className="text-xs text-fg-subtle truncate leading-tight">{par}</div>}
              {tx.notes && (
                <p className="text-xs text-fg-subtle truncate leading-tight mt-0.5">{tx.notes}</p>
              )}
            </div>
          </div>
        </td>

        {/* Cantidad, a la derecha y con cifras tabulares (#554) */}
        {ver('cantidad') && (
          <td className="px-3 py-2.5 text-right align-middle whitespace-nowrap">
            <span className={`text-sm mono font-semibold ${amountColor}`}>{sign}{formatAmount(tx.amount_net, 6)}</span>
          </td>
        )}

        {/* Valor en la moneda de visualización */}
        {ver('valor') && <td className="px-3 py-2.5 text-right align-middle whitespace-nowrap">
          <div>
            <ValuedAmount value={eurValue} hint={valueHint} currency={currency} tabIndex={tabbable ? undefined : -1}
              className={`text-sm mono font-semibold ${tx.value_source === 'estimado' ? 'text-fg-muted' : 'text-fg'}`} />
          </div>
          {eurValue != null && priceLine && <div className="text-xs text-fg-subtle mono mt-0.5">@ {priceLine}</div>}
        </td>}

        {/* Fee: propia y agrupadas (#371) */}
        {ver('fee') && <td className="px-3 py-2.5 align-middle">
          <FeeCell tx={tx} currency={currency} paidElsewhere={flow === 'entrada'} tabIndex={tabbable ? undefined : -1} />
        </td>}

        {/* Wallet */}
        {ver('wallet') && <td className="px-3 py-2.5 align-middle">
          {/* Origen y destino en cualquier operación hacia una wallet propia (#395). */}
          {tx.destination_wallet_name ? (
            <div className="flex items-center gap-1 flex-wrap">
              {flow && (
                <span className={`text-xs px-1.5 py-0.5 rounded-lg font-medium bg-background-tertiary ${flow === 'entrada' ? 'text-positive' : 'text-fg-muted'}`}>
                  {flow === 'entrada' ? 'Entrada' : 'Salida'}
                </span>
              )}
              <span className="sr-only">de</span>
              <span className="text-xs px-2 py-0.5 rounded-lg font-semibold"
                style={{ backgroundColor: `${alpha(tx.wallet_color, 9)}`, color: ink(tx.wallet_color) }}>
                {tx.wallet_name}
              </span>
              <ArrowRight size={10} aria-hidden="true" className="text-fg-subtle shrink-0" /><span className="sr-only">hacia</span>
              <span className="text-xs px-2 py-0.5 rounded-lg font-semibold"
                style={{ backgroundColor: `${alpha(tx.destination_wallet_color ?? T.muted, 9)}`, color: ink(tx.destination_wallet_color ?? T.muted) }}>
                {tx.destination_wallet_name}
              </span>
            </div>
          ) : (
            <>
              <span className="text-xs px-2 py-0.5 rounded-lg font-semibold"
                style={{ backgroundColor: `${alpha(tx.wallet_color, 9)}`, color: ink(tx.wallet_color) }}>
                {tx.wallet_name}
              </span>
              {/* Mismo inicio que el texto de la etiqueta (px-2); sin repetir el nombre de la wallet. */}
              {tx.account && !mismoTexto(tx.account, tx.wallet_name) && <div className="text-xs text-fg-subtle mt-0.5 px-2">{tx.account}</div>}
            </>
          )}
        </td>}

        {/* Saldo del activo filtrado (#380) */}
        {balance && <BalanceCell value={balance.value} asset={balance.asset} tabIndex={tabbable ? undefined : -1} />}

        {/* Acciones */}
        <td className="px-3 py-2.5 align-middle" onClick={e => e.stopPropagation()}>
          <div className="flex items-center justify-end gap-0.5">
            {!confirmDelete && (
              // Ocultas en reposo, pero visibles con hover, con foco dentro de la
              // fila y siempre en pantallas táctiles, donde no hay hover (#351).
              <div className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity flex gap-0.5">
                <Hint label="Editar transacción">
                  <button type="button" onClick={() => onEdit(tx)} tabIndex={tabbable ? undefined : -1}
                    className={iconButtonClasses('md', false, '', 'brand')}
  aria-label="Editar transacción">
                    <PenLine size={12} aria-hidden="true" />
                  </button>
                </Hint>
                {tx.manually_added && (
                  <Hint label={recalculando ? ESPERA_BORRADO : 'Eliminar transacción'}>
                    <button type="button" ref={deleteRef} disabled={recalculando} onClick={() => setConfirmDelete(true)} tabIndex={tabbable ? undefined : -1}
                      className={iconButtonClasses('md', false, '', 'danger')}
  aria-label="Eliminar transacción">
                      <Trash2 size={12} aria-hidden="true" />
                    </button>
                  </Hint>
                )}
              </div>
            )}
            {tx.manually_added && confirmDelete && (
              <DeleteConfirm onConfirm={() => onDelete(tx.id)} onCancel={cancelDelete} isDeleting={isDeleting} recalculando={recalculando} />
            )}
            <Hint label="Ver detalle">
              <button type="button" onClick={() => onOpen(tx.id)} aria-haspopup="dialog" tabIndex={tabbable ? undefined : -1}
                className={iconButtonClasses('sm')} aria-label="Ver detalle">
                <PanelRightOpen size={12} aria-hidden="true" />
              </button>
            </Hint>
          </div>
        </td>
      </tr>

    </>
  )
}
