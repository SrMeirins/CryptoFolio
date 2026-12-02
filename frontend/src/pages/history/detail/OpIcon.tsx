import { ArrowLeftRight, Banknote, CircleDot, Gift, Repeat, ShoppingBag, Zap } from 'lucide-react'
import { opMetaOf, type OpLike } from '../../../constants/operations'

// Icono del tipo de operación en la cabecera del detalle (#556), por su grupo,
// en una baldosa con el color del tipo. Decorativo: el título dice el tipo.

function Glyph({ tx }: { tx: OpLike }) {
  const meta = opMetaOf(tx)
  if (meta.label === 'Permuta') return <Repeat size={19} />
  switch (meta.group) {
    case 'buy': return <ShoppingBag size={19} />
    case 'sell': return <Banknote size={19} />
    case 'transfer': return <ArrowLeftRight size={19} />
    case 'income': return <Gift size={19} />
    case 'fee': return <Zap size={19} />
    default: return <CircleDot size={19} />
  }
}

export function OpIcon({ tx }: { tx: OpLike }) {
  const { color } = opMetaOf(tx)
  return (
    <span aria-hidden="true" className="grid place-items-center w-9.5 h-9.5 rounded-xl shrink-0 border"
      style={{ color, background: `color-mix(in srgb, ${color} 15%, transparent)`, borderColor: `color-mix(in srgb, ${color} 35%, transparent)` }}>
      <Glyph tx={tx} />
    </span>
  )
}
