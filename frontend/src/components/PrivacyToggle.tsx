import { Eye, EyeOff } from 'lucide-react'
import { usePrivacyStore } from '../store/privacyStore'
import { Tooltip, iconButtonClasses, ICONO_BARRA } from './ui'

// Botón del modo privacidad de la barra superior (#254): oculta importes y
// cantidades en toda la app; precios de mercado y porcentajes siguen visibles.
export function PrivacyToggle() {
  const hidden = usePrivacyStore(s => s.hidden)
  const toggle = usePrivacyStore(s => s.toggle)
  return (
    <Tooltip
      label="Modo privacidad"
      triggerLabel={hidden ? 'Mostrar importes' : 'Ocultar importes'}
      onActivate={toggle}
      triggerClassName={iconButtonClasses('barra', false, hidden ? 'border-brand/40 bg-brand/12 text-brand-ink hover:text-brand-ink hover:bg-brand/12' : '')}
      trigger={hidden ? <EyeOff size={ICONO_BARRA} aria-hidden="true" /> : <Eye size={ICONO_BARRA} aria-hidden="true" />}>
      <p>{hidden ? 'Importes y cantidades ocultos.' : 'Oculta importes y cantidades para compartir pantalla.'}</p>
      <p className="text-fg-subtle">Los precios de mercado y los porcentajes siguen visibles.</p>
    </Tooltip>
  )
}
