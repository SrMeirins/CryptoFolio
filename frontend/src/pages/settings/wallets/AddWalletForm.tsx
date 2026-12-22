import { useId, useRef, useState } from 'react'
import { inputClass } from './helpers'
import { explicarFallo } from '../../../utils/explicarFallo'
import { ColorPicker } from './ColorPicker'
import { cardClasses, buttonClasses, Dropdown } from '../../../components/ui'

export function AddWalletForm({ onSave, onCancel }: {
  onSave: (data: Record<string, unknown>) => Promise<void>
  onCancel: () => void
}) {
  const id = useId()
  const [name, setName]   = useState('')
  const [type, setType]   = useState('hardware')
  const [color, setColor] = useState('#6366f1')
  const [notes, setNotes] = useState('')
  // Error del alta junto al nombre (#722), p. ej. si ya existe con otra caja.
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)

  async function crear() {
    setSaving(true)
    setError(null)
    try {
      await onSave({ name: name.trim(), type, color, notes: notes || null })
    } catch (e) {
      setError(explicarFallo(e))
      // El botón queda desactivado mientras guarda: el foco vuelve al nombre, que es lo que hay que corregir.
      nameRef.current?.focus()
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className={cardClasses('md', 'space-y-4')}>
      <h3 className="font-medium text-sm">Nueva wallet</h3>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-1">
          <label htmlFor={`${id}-nombre`} className="text-xs text-fg-subtle">Nombre *</label>
          <input id={`${id}-nombre`} ref={nameRef} value={name} onChange={e => { setName(e.target.value); setError(null) }}
            aria-invalid={error !== null} aria-describedby={error ? `${id}-error` : undefined}
            placeholder="Mi Tangem, Ledger Nano..." className={inputClass} autoFocus />
          {error && <p id={`${id}-error`} role="alert" className="text-xs text-negative-ink">{error}</p>}
        </div>
        <div className="space-y-1">
          <label className="text-xs text-fg-subtle">Tipo *</label>
          <Dropdown label="Tipo de wallet" value={type} onChange={setType} className="w-full"
            options={[
              { value: 'hardware', label: 'Hardware wallet' },
              { value: 'software', label: 'Software wallet' },
              { value: 'exchange', label: 'Exchange' },
              { value: 'bank', label: 'Banco / Fiat' },
            ]} />
        </div>
      </div>
      <div className="space-y-1">
        <label className="text-xs text-fg-subtle">Color</label>
        <ColorPicker value={color} onChange={setColor} size="md" preview={name.trim()} />
      </div>
      <div className="space-y-1">
        <label className="text-xs text-fg-subtle">Notas (opcional)</label>
        <input value={notes} onChange={e => setNotes(e.target.value)}
          placeholder="Tangem Card modelo 2..." className={inputClass} />
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="px-4 py-2 text-sm text-fg-muted hover:text-fg transition-colors">Cancelar</button>
        <button type="button" onClick={() => void crear()} disabled={!name.trim() || saving}
          className={buttonClasses('primary', 'md')}>
          {saving ? 'Creando…' : 'Crear wallet'}
        </button>
      </div>
    </div>
  )
}
