import type { ReactNode } from 'react'
import type { TransactionDetail } from '../../../api/portfolio'
import { CopyButton } from '../../../components/CopyButton'
import { OriginSection } from './OriginSection'
import { OnchainSection } from './OnchainSection'

// Datos técnicos del detalle (#556), plegados: identificador, archivo y filas
// originales (#374) y datos on-chain (#373).

function Sub({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h4 className="text-xs text-fg-muted font-semibold mb-1.5">{title}</h4>
      {children}
    </div>
  )
}

export function TechnicalData({ data }: { data: TransactionDetail }) {
  const tx = data.transaction
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-brand-ink hover:underline rounded focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
        Identificador, archivo de origen y datos on-chain
      </summary>
      <div className="mt-3 space-y-4">
        <Sub title="ID">
          <p className="mono text-fg-subtle break-all flex items-center gap-1">{tx.id}<CopyButton text={tx.id} size={14} title="Copiar ID" className="justify-center w-6 h-6 rounded" /></p>
        </Sub>
        <Sub title="Origen"><OriginSection origin={data.origin} manual={tx.manually_added} /></Sub>
        {(data.onchain.tx_hash || data.onchain.address) && <Sub title="On-chain"><OnchainSection onchain={data.onchain} /></Sub>}
      </div>
    </details>
  )
}
