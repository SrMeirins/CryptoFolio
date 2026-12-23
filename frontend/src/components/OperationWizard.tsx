import { useState, useEffect, useRef, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronRight, ChevronLeft, CheckCircle, X } from 'lucide-react'
import { portfolioApi, type OperationType, type CatalogData, type Transaction } from '../api/portfolio'
import { buildInitialFields } from '../utils/operationWizardFields'
import { buttonClasses, iconButtonClasses, Skeleton, SkeletonGroup, QueryError, Notice } from './ui'
import { TypeStep } from './nuevaOperacion/TypeStep'
import { FieldsStep } from './nuevaOperacion/FieldsStep'
import { useSimulacion } from './nuevaOperacion/useSimulacion'
import { guardarReciente, campoDeSalida, FIAT_CON_IMPORTE } from './nuevaOperacion/tiposOperacion'
import { camposRecordados } from './nuevaOperacion/recordar'
import { camposDelTipo, DESTINO_EXTERNO, precioDesfasado, RENTAS_ESPECIE, type ActivoDelCatalogo } from './manualTxData'
import { formatPrice } from '../utils/format'
import { useWalletsQuery } from '../hooks/useWallets'
import { devueltoDe, hashValido } from './nuevaOperacion/activos'
import { diaUtc, nombreFuente, type EstadoPrecio } from './nuevaOperacion/precio'
import { TACTIL } from './nuevaOperacion/estilos'
import { filasDe } from './nuevaOperacion/bloques'

interface OperationWizardProps {
  unknownOperation?: {
    originalLabel: string; timestamp: string; asset: string; amount: number
    /** Filas del archivo con este tipo (#829). */
    filas?: number
    rawData?: Record<string, unknown>
  }
  initialValues?: { operationTypeId: string; fields: Record<string, unknown> }
  onComplete: (result: WizardResult) => void
  onCancel: () => void
  /** id del título, para nombrar el diálogo que lo contiene. */
  titleId?: string
  /** Aviso bajo el título (p. ej. al editar una importada, #378). */
  notice?: ReactNode
  /** Operación que se edita: la simulación del efecto fiscal la retira antes de calcular (#551). */
  original?: Transaction
  /** Avisa de si hay algo escrito que se perdería al cerrar (#551). */
  onCambios?: (hay: boolean) => void
}

export interface WizardResult {
  operationTypeId: string
  fields: Record<string, unknown>
  applyToAll?: boolean
}

// ── Componente principal ───────────────────────────────────────────────────
// Espera al catálogo y monta el formulario solo cuando está disponible.
export function OperationWizard(props: OperationWizardProps) {
  const catalogQ = useQuery({ queryKey: ['operation-catalog'], queryFn: portfolioApi.getCatalog })
  const { data: catalog } = catalogQ

  if (!catalog) {
    if (catalogQ.isError) return <QueryError what="el catálogo de operaciones" error={catalogQ.error} onRetry={() => void catalogQ.refetch()} />
    return (
      <SkeletonGroup label="Cargando el catálogo de operaciones" className="h-64 space-y-3 p-1">
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-2/3" />
        <Skeleton className="h-24 w-full" />
      </SkeletonGroup>
    )
  }
  return <OperationWizardForm {...props} catalog={catalog} />
}

function OperationWizardForm({ catalog, unknownOperation, initialValues, onComplete, onCancel, titleId, notice, original, onCambios }: OperationWizardProps & { catalog: CatalogData }) {
  // Modo edición: tipo y campos precargados desde initialValues. Si el tipo
  // no tiene formulario, se empieza en «Tipo» sin perder los campos (#394).
  const initialType = initialValues
    ? catalog.operations.find(op => op.id === initialValues.operationTypeId) ?? null
    : null
  const [step, setStep]                 = useState<'type' | 'fields'>(initialType ? 'fields' : 'type')
  const [selectedType, setSelectedType] = useState<OperationType | null>(initialType)
  const [fieldValues, setFieldValues]   = useState<Record<string, unknown>>(
    () => buildInitialFields(initialValues?.fields ?? {}, unknownOperation),
  )
  // Al catalogar una fila de un CSV, lo normal es que valga para todas las del tipo (#829).
  const [applyToAll, setApplyToAll]     = useState(!!unknownOperation)
  // Valores de partida (los de la operación que se edita y lo que se propone solo): no son cambios.
  const iniciales = useRef(fieldValues)
  // Resultado de la última consulta de precio, con la clave (activo y día) a la que responde.
  const [consulta, setConsulta]         = useState<{ clave: string; estado: EstadoPrecio } | null>(null)

  // Activos que conoce la app y saldos por wallet: una sola carga al abrir el diálogo (#551).
  const activosQ = useQuery({
    queryKey: ['nueva-operacion-activos'],
    queryFn: async () => ({ conocidos: await portfolioApi.getAssets(), saldos: await portfolioApi.getSaldosWallet() }),
    staleTime: Infinity, gcTime: 0, retry: false,
  })
  const conocidos = activosQ.data?.conocidos ?? []
  const saldos = activosQ.data?.saldos ?? []

  // Al cambiar de paso, si el usuario vació la fecha, vuelve a "ahora"
  // (salvo que la operación venga de un CSV, que ya trae su propia fecha).
  function goToStep(next: 'type' | 'fields') {
    setStep(next)
    if (!fieldValues.timestamp && !unknownOperation) {
      setFieldValues(prev => ({ ...prev, timestamp: new Date().toISOString() }))
    }
  }

  // Precio del día del activo elegido (#551): solo cuando hay un activo elegido (no al teclear),
  // del día UTC de la operación, como el motor y los importadores. Un precio escrito a mano no se pisa.
  const conPrecioAuto = !!selectedType && (selectedType.fields.some(f => f.name === 'price_eur' && f.auto) || FIAT_CON_IMPORTE.has(selectedType.id))
  const activoElegido = typeof fieldValues.asset === 'string' ? fieldValues.asset : ''
  // Activo nuevo del catálogo (#677): su precio se busca por su id de CoinGecko.
  const delCatalogo = fieldValues.activo_catalogo as ActivoDelCatalogo | undefined
  const idCatalogo = delCatalogo && delCatalogo.symbol === activoElegido.toUpperCase() ? delCatalogo.id : undefined
  const marca = typeof fieldValues.timestamp === 'string' ? fieldValues.timestamp : ''
  const aMano = fieldValues.price_eur !== undefined && fieldValues.price_eur !== ''
  const diaPrecio = marca ? diaUtc(marca) : ''
  const clavePrecio = `${activoElegido}|${diaPrecio}|${idCatalogo ?? ''}`
  // Rendimiento editado con el precio guardado de otra fecha u otro activo (#707, decisión B):
  // se consulta el de mercado del nuevo día para ofrecerlo, sin pisar el guardado.
  const desfase = precioDesfasado(original, fieldValues)
  const consultar = conPrecioAuto && (!aMano || !!desfase) && !!activoElegido && !!diaPrecio
  useEffect(() => {
    if (!consultar) return
    let vigente = true
    const espera = setTimeout(async () => {
      let estado: EstadoPrecio
      try {
        const r = await portfolioApi.getHistoricalPrice(activoElegido, diaPrecio, idCatalogo)
        estado = r.price_eur && r.price_eur > 0
          ? { tipo: 'obtenido', precio: r.price_eur, fuente: nombreFuente(r.source), fecha: r.date }
          : { tipo: 'sin_precio' }
      } catch { estado = { tipo: 'sin_precio' } }
      if (vigente) setConsulta({ clave: clavePrecio, estado })
    }, 500)
    return () => { vigente = false; clearTimeout(espera) }
  }, [consultar, activoElegido, diaPrecio, clavePrecio, idCatalogo])
  const mercadoNuevo: EstadoPrecio | null = desfase ? (consulta?.clave === clavePrecio ? consulta.estado : { tipo: 'consultando' }) : null
  const precio: EstadoPrecio = aMano ? { tipo: 'a_mano' }
    : !consultar ? { tipo: 'pendiente' }
      : consulta?.clave === clavePrecio ? consulta.estado : { tipo: 'consultando' }

  function handleFieldChange(name: string, value: unknown) {
    // Al cambiar de activo se descarta el precio del anterior, también el escrito a mano.
    // El activo se elige antes que la wallet (#551): una wallet sin saldo de él no lo borra, se avisa junto al campo.
    // Salvo al editar un rendimiento (#707, decisión B): se conserva y se avisa, la persona decide.
    const conservarPrecio = !!original && RENTAS_ESPECIE.has(original.operation_type)
    setFieldValues(prev => ({ ...prev, [name]: value, ...(name === 'asset' && value !== prev.asset && !conservarPrecio ? { price_eur: '' } : {}) }))
    // Se avisa en el mismo evento (el efecto llega un render después): un clic fuera inmediato también pide confirmar.
    if (value !== undefined && value !== '' && value !== null) onCambios?.(true)
  }

  const wallets = useWalletsQuery()
  function handleSelectType(op: OperationType) {
    setSelectedType(op)
    guardarReciente(op.id)
    // Operación nueva: las últimas wallets y el activo de la comisión de este tipo, sin pisar lo ya escrito.
    if (!initialValues && !unknownOperation) {
      const pide = new Set(op.fields.map(f => f.name))
      const recordados: Record<string, unknown> = camposRecordados(op.id, pide, new Set(wallets.map(w => w.id)))
      // Una retirada va, si no se dice otra cosa, a una wallet externa.
      if (op.id === 'WITHDRAW' && !recordados.to_wallet) recordados.to_wallet = DESTINO_EXTERNO
      setFieldValues(prev => {
        const next = { ...prev }
        for (const [k, v] of Object.entries(recordados)) if (next[k] === undefined || next[k] === '') next[k] = v
        // Un destino que quedó de otro tipo no vale si coincide con el origen o es la wallet externa fuera de una retirada.
        if (next.to_wallet && (next.to_wallet === next.from_wallet || (next.to_wallet === DESTINO_EXTERNO && op.id !== 'WITHDRAW'))) delete next.to_wallet
        iniciales.current = { ...iniciales.current, ...Object.fromEntries(Object.keys(recordados).map(k => [k, next[k]])) }
        return next
      })
    }
    goToStep('fields')
  }

  // Una retirada importada aún pendiente de destino se puede editar sin asignarlo (el servidor lo admite).
  const destinoOpcional = !!original && original.operation_type === 'WITHDRAW' && !original.destination_wallet_id
  const exigido = (f: { name: string; required: boolean }) => f.required && !(destinoOpcional && f.name === 'to_wallet')
  function isFormValid() {
    if (!selectedType) return false
    return selectedType.fields.filter(exigido).every(f => {
      const val = fieldValues[f.name]
      return val !== undefined && val !== null && val !== ''
    })
  }
  // Errores que bloquean el paso siguiente: cantidades que no sean mayores que cero y hash con caracteres no válidos.
  const errores: string[] = []
  for (const f of selectedType?.fields ?? []) {
    const v = fieldValues[f.name]
    if (f.type === 'number' && typeof v === 'number' && f.name !== 'price_eur' && f.name !== 'fee_amount' && f.name !== 'cost_amount' && v <= 0) errores.push(`«${f.label}» debe ser mayor que cero.`)
    if (f.type === 'number' && typeof v === 'number' && v < 0) errores.push(`«${f.label}» no puede ser negativo.`)
    if (f.name === 'tx_hash' && String(v ?? '') !== (original?.tx_hash ?? '') && !hashValido(String(v ?? ''))) errores.push('El hash de la transacción tiene caracteres no válidos.')
  }
  // Una permuta cambia un activo por otro: el mismo a los dos lados no tiene sentido.
  if (selectedType?.fields.some(f => f.name === 'cost_asset') && typeof fieldValues.asset === 'string' && fieldValues.asset
    && String(fieldValues.cost_asset ?? '').toUpperCase() === fieldValues.asset.toUpperCase()) {
    errores.push('El activo recibido y el entregado no pueden ser el mismo.')
  }
  if (typeof fieldValues.to_wallet === 'string' && fieldValues.to_wallet && fieldValues.to_wallet === fieldValues.from_wallet && selectedType?.fields.some(f => f.name === 'to_wallet')) {
    errores.push('La wallet de destino no puede ser la misma que la de origen.')
  }
  // Compra o venta con EUR sin precio del día ni escrito: el importe pasa a ser obligatorio (#551);
  // sin él se guardaría con coste o ingreso 0 (el servidor también lo rechaza).
  const campoImporte = selectedType && FIAT_CON_IMPORTE.has(selectedType.id) ? selectedType.fields.find(f => f.name === 'cost_amount') : undefined
  const vacio = (v: unknown) => v === undefined || v === null || v === ''
  const importeObligatorio = !unknownOperation && !!campoImporte && vacio(fieldValues.cost_amount) && precio.tipo === 'sin_precio'
  // Mientras se consulta el precio, sin importe no se sigue: si la consulta falla, pasa a ser obligatorio.
  const valid = isFormValid() && errores.length === 0 && !importeObligatorio
    && !(!unknownOperation && !!campoImporte && vacio(fieldValues.cost_amount) && precio.tipo === 'consultando')
  // Lo que falta para seguir, dicho junto al botón (#551): antes solo se veía el botón apagado.
  // En el orden en que se ven en el formulario (#551).
  const enPantalla = selectedType ? [...filasDe(selectedType.fields, selectedType.id).flat(), ...selectedType.fields] : []
  const faltan = [...new Set(enPantalla)].filter(f => (exigido(f) || (importeObligatorio && f === campoImporte)) && vacio(fieldValues[f.name])).map(f => f.label)

  // Algo escrito que se perdería al cerrar: un campo distinto del inicial (la fecha puesta sola no cuenta).
  useEffect(() => {
    const ini = iniciales.current
    onCambios?.(Object.entries(fieldValues).some(([k, v]) => k !== 'timestamp' && v !== undefined && v !== '' && v !== null && v !== ini[k])
      || (fieldValues.timestamp !== ini.timestamp && !!ini.timestamp))
  }, [fieldValues, onCambios])

  /**
   * Campos que se envían, los mismos para la simulación y al guardar: los del tipo y el precio del día
   * obtenido tal cual (lo guardado coincide con lo mostrado); en compra y venta con EUR, solo si no se
   * escribió el importe (el servidor lo calcula con él).
   */
  function camposFinales(tipo: OperationType): Record<string, unknown> {
    // Copia: camposDelTipo puede devolver el mismo objeto del estado, que no se debe tocar.
    const finalFields = { ...camposDelTipo(tipo, fieldValues, !!original) }
    const conImporte = finalFields.cost_amount !== undefined && finalFields.cost_amount !== ''
    if (precio.tipo === 'obtenido' && !finalFields.price_eur && !(FIAT_CON_IMPORTE.has(tipo.id) && conImporte)) finalFields.price_eur = precio.precio
    return finalFields
  }

  function handleComplete() {
    if (!selectedType || !valid) return
    const finalFields = camposFinales(selectedType)
    onComplete({ operationTypeId: selectedType.id, fields: finalFields, applyToAll })
  }

  // Al catalogar una operación de un CSV no hay nada que simular: el efecto
  // se ve al importar. En el resto, el motor FIFO calcula el efecto en vivo.
  const { preview, calculando } = useSimulacion({
    tipo: selectedType, campos: selectedType ? camposFinales(selectedType) : fieldValues, completo: valid && step === 'fields', activa: !unknownOperation, original,
  })

  // Saldo actual del activo que sale, en la wallet de origen (de la carga inicial). Al editar, lo que
  // la operación original ya sacaba vuelve al saldo; en una permuta, lo entregado.
  const salida = selectedType ? campoDeSalida(selectedType) : null
  const activoSalida = salida && typeof fieldValues[salida.asset] === 'string' ? (fieldValues[salida.asset] as string).toUpperCase() : ''
  const walletSalida = typeof fieldValues.from_wallet === 'string' ? fieldValues.from_wallet : ''
  const devuelto = original ? devueltoDe(original) : null
  const saldo = activoSalida && walletSalida && activoSalida !== 'EUR' && activosQ.data
    ? saldos.filter(s => s.asset.toUpperCase() === activoSalida && s.wallet_id === walletSalida).reduce((t, s) => t + s.saldo, 0)
      + (devuelto && devuelto.walletId === walletSalida && devuelto.asset === activoSalida ? devuelto.cantidad : 0)
    : null

  // Atajo del diálogo (#551): Ctrl+Intro revisa y guarda.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (step !== 'fields') return
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); handleComplete() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // Cada paso empieza arriba: sin esto, el paso 2 heredaba el desplazamiento de la lista de tipos.
  const contenido = useRef<HTMLDivElement>(null)
  useEffect(() => { contenido.current?.scrollTo({ top: 0 }) }, [step])

  // Al cambiar de paso el botón enfocado se desmonta y el foco caería a body: pasa al encabezado del paso
  // «Detalles» (no a su primer campo: el combobox de activo abre su lista al recibir el foco y taparía el
  // formulario). Al volver a «Tipo», el buscador ya se enfoca solo. La región «status» anuncia el cambio.
  const pasoPrevio = useRef(step)
  const encabezadoPaso = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (pasoPrevio.current === step) return
    pasoPrevio.current = step
    if (step === 'fields') encabezadoPaso.current?.focus()
  }, [step])

  const pasos = [{ key: 'type', label: 'Tipo' }, { key: 'fields', label: 'Detalles' }] as const
  const titulo = unknownOperation ? 'Catalogar operación' : initialValues ? 'Editar operación' : 'Nueva operación'

  return (
    <div className="flex flex-col h-full min-h-0">

      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-border shrink-0">
        <div>
          <h2 id={titleId} className="font-semibold text-xl">{titulo}</h2>
          {notice}
          {unknownOperation && (
            <p className="text-sm text-fg-muted mt-0.5">
              Original: <span className="text-warning mono">{unknownOperation.originalLabel}</span>
              {' · '}{unknownOperation.asset} {unknownOperation.amount}
              {' · '}{new Date(unknownOperation.timestamp).toLocaleDateString('es-ES')}
            </p>
          )}
        </div>
        <button type="button" onClick={onCancel} aria-label="Cerrar" className={iconButtonClasses('sm', false, 'min-w-8 min-h-8 max-sm:min-w-11 max-sm:min-h-11')}>
          <X size={18} />
        </button>
      </div>

      {/* Progreso */}
      <div className="flex items-center gap-2 px-6 py-3 border-b border-border shrink-0 bg-background-primary/50">
      <ol aria-label="Pasos" className="flex items-center gap-2">
        {pasos.map((s, i) => {
          const cur = step === 'type' ? 0 : 1
          return (
            <li key={s.key} aria-current={i === cur ? 'step' : undefined} className="flex items-center gap-2">
              {i > 0 && <ChevronRight size={11} aria-hidden="true" className="text-fg-subtle" />}
              <div className={`flex items-center gap-2 text-sm font-medium ${i === cur ? 'text-brand' : i < cur ? 'text-positive' : 'text-fg-subtle'}`}>
                <div className={`w-6 h-6 rounded-full flex items-center justify-center text-sm ${
                  i === cur ? 'bg-brand-solid text-on-brand' : i < cur ? 'bg-positive text-on-positive' : 'bg-background-tertiary text-fg-subtle'
                }`}>
                  {i < cur ? <CheckCircle size={11} aria-hidden="true" /> : i + 1}
                </div>
                {s.label}
              </div>
            </li>
          )
        })}
      </ol>
      {selectedType && step !== 'type' && (
        <span className="ml-auto text-sm px-3 py-0.5 rounded-full font-medium bg-overlay/8 text-fg-muted">{selectedType.label}</span>
      )}
      </div>

      <p role="status" className="sr-only">
        Paso {step === 'type' ? 1 : 2} de {pasos.length}: {step === 'type' ? pasos[0].label : pasos[1].label}
      </p>

      {/* Contenido */}
      <div ref={contenido} className="relative flex-1 overflow-y-auto scroll-pb-44 max-md:scroll-pb-64">
        {step === 'fields' && <h3 ref={encabezadoPaso} tabIndex={-1}
          className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-1 focus:z-10 focus:rounded-md focus:bg-background-card focus:px-2 focus:py-0.5 focus:text-xs focus:font-medium focus:text-fg-muted focus:outline-hidden focus:ring-2 focus:ring-brand">Detalles de la operación</h3>}
        {step === 'type' && <TypeStep catalog={catalog} onSelect={handleSelectType} soloTiposPropios={!!unknownOperation} />}
        {step === 'fields' && selectedType && desfase && original && (
          <AvisoPrecioDesfasado desfase={desfase} guardado={Number(original.price_per_unit)} mercado={mercadoNuevo}
            onUsar={p => handleFieldChange('price_eur', p)} />
        )}
        {step === 'fields' && selectedType && (
          <FieldsStep tipo={selectedType} valores={fieldValues} onChange={handleFieldChange}
            preview={preview} calculando={calculando} saldo={saldo}
            estadoPrecio={precio} salidaConSaldo={!unknownOperation} conocidos={conocidos} saldos={saldos} devuelto={devuelto} errores={errores}
            aplicarATodas={unknownOperation ? { etiqueta: unknownOperation.originalLabel, filas: unknownOperation.filas, valor: applyToAll, onChange: setApplyToAll } : undefined}
            onAhora={() => handleFieldChange('timestamp', new Date().toISOString())} />
        )}
      </div>

      {/* Pie */}
      <div className="flex items-center justify-between px-5 py-3.5 border-t border-border shrink-0">
        <button type="button" onClick={() => (step === 'type' ? onCancel() : goToStep('type'))}
          className={`flex items-center gap-1.5 px-3 ${TACTIL} text-sm text-fg-muted hover:text-fg transition-colors rounded-lg focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand`}>
          <ChevronLeft size={14} aria-hidden="true" />
          {step === 'type' ? 'Cancelar' : 'Atrás'}
        </button>

        {step === 'fields' && (
          <div className="flex items-center gap-3 min-w-0">
            {/* En móvil, la cuenta («Faltan 2 campos»); la lista, para el lector y en escritorio. */}
            <p id="nueva-operacion-falta" aria-live="polite" className="text-sm text-fg-muted text-right min-w-0">
              {faltan.length > 0
                ? <><span className="max-sm:sr-only">Falta: {faltan.join(', ')}.</span><span aria-hidden="true" className="sm:hidden">{faltan.length === 1 ? 'Falta 1 campo' : `Faltan ${faltan.length} campos`}</span></>
                : errores.length > 0 ? 'Corrige lo que se indica en el resumen.' : ''}
            </p>
            <button type="button" onClick={handleComplete} disabled={!valid} aria-keyshortcuts="Control+Enter"
              aria-describedby="nueva-operacion-falta" className={buttonClasses('accion', 'lg', 'flex shrink-0')}>
              <span>{unknownOperation ? 'Catalogar' : <>Revisar<span className="max-sm:hidden"> y guardar</span></>}</span>
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

/** Aviso al editar un rendimiento (#707, decisión B): el precio guardado era de la fecha o del activo anteriores. */
function AvisoPrecioDesfasado({ desfase, guardado, mercado, onUsar }: {
  desfase: { fecha: boolean; activo: boolean }
  guardado: number
  mercado: EstadoPrecio | null
  onUsar: (precio: number) => void
}) {
  const de = desfase.fecha && desfase.activo ? 'de la fecha y del activo anteriores' : desfase.fecha ? 'de la fecha anterior' : 'del activo anterior'
  return (
    <div className="px-5 pt-4" data-precio-desfasado>
      <Notice tipo="aviso" title={`El precio guardado (${formatPrice(guardado)}) era ${de}`} role="status"
        action={mercado?.tipo === 'obtenido' ? (
          <button type="button" onClick={() => onUsar(mercado.precio)}
            className="text-warning-ink hover:underline font-medium rounded focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
            Usar {formatPrice(mercado.precio)} (mercado)
          </button>
        ) : undefined}>
        <p>
          {mercado?.tipo === 'obtenido' ? 'Puedes usar el precio de mercado del nuevo día o mantener el guardado.'
            : mercado?.tipo === 'consultando' ? 'Consultando el precio de mercado del nuevo día...'
              : 'No hay precio de mercado del nuevo día: revisa el precio antes de guardar.'}
        </p>
      </Notice>
    </div>
  )
}
