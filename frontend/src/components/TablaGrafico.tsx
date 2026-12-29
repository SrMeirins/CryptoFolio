// Alternativa accesible de un gráfico (#749, como la de #351): una tabla con
// los mismos valores de la serie, oculta a la vista. Envuelta en un div para
// que ningún navegador pinte su leyenda (#413).
export function TablaGrafico({ caption, columnas, filas, columnaEtiqueta = 'Periodo' }: {
  caption: string
  columnas: readonly string[]
  filas: readonly { id: string | number; etiqueta: string; celdas: readonly string[] }[]
  columnaEtiqueta?: string
}) {
  return (
    <div className="sr-only" data-testid="tabla-grafico">
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr><th scope="col">{columnaEtiqueta}</th>{columnas.map(c => <th key={c} scope="col">{c}</th>)}</tr>
        </thead>
        <tbody>
          {filas.map(f => (
            <tr key={f.id}>
              <th scope="row">{f.etiqueta}</th>
              {f.celdas.map((v, i) => <td key={i}>{v}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Región `status` con el punto activo: la lee el lector de pantalla al recorrer el gráfico. */
export function PuntoActivoAnuncio({ texto }: { texto: string | null }) {
  return <p role="status" aria-live="polite" data-testid="punto-activo" className="sr-only">{texto ?? ''}</p>
}

/** Pista visible mientras el gráfico tiene el foco del teclado (#749); el lector ya la oye en la etiqueta del gráfico. */
export function PistaTeclado({ visible, texto = 'Alt + flechas: leer cada punto' }: { visible: boolean; texto?: string }) {
  if (!visible) return null
  return (
    <span aria-hidden="true" data-testid="pista-teclado"
      className="absolute left-2 top-1 z-10 pointer-events-none rounded-sm bg-background-card/90 px-1.5 py-0.5 text-[11px] text-fg-subtle">
      {texto}
    </span>
  )
}
