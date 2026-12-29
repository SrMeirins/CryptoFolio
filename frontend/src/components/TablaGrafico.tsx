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
