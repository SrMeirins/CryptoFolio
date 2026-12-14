// Comisión mayor que lo cobrado (#704): el motor acota la transmisión a 0 y
// suma el exceso a la pérdida de la operación. Aquí, el umbral del aviso y sus
// textos, compartidos por el motor, el resumen de importación, la vista previa
// de Nueva operación y el guardado. Módulo puro (sin BD).

/** Exceso mínimo que se avisa: por debajo, redondea a 0,00 € y no aporta nada. */
export const EXCESO_COMISION_AVISO_EUR = 0.005;

export interface ComisionMayor {
  txId: string;
  asset: string;
  /** Día de la operación, YYYY-MM-DD (UTC). */
  fecha: string;
  excesoEur: number;
}

// Los mismos meses que el frontend (`MONTHS` de utils/fiscalTable.ts): «sept», no «sep».
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic'];

/** «2024-02-01» como «1 feb 2024». */
export function fechaLegible(fecha: string): string {
  const [y, m, d] = fecha.split('-').map(Number);
  return `${d} ${MESES[m - 1]} ${y}`;
}

function eur(v: number): string {
  // Separador de miles siempre, como `formatEur` del frontend («1.234,50 €», no «1234,50 €»).
  // La lib de TypeScript del backend aún no tipa `useGrouping: 'always'`; Node sí lo admite.
  const opciones = { style: 'currency', currency: 'EUR', useGrouping: 'always' } as unknown as Intl.NumberFormatOptions;
  return new Intl.NumberFormat('es-ES', opciones).format(v);
}

/** Aviso interno del motor (`result.warnings`): lleva el id para depurar; `clasificar` lo traduce. */
export function avisoMotor(c: ComisionMayor): string {
  return `Comisión mayor que lo cobrado: ${c.asset} (tx ${c.txId}, ${c.fecha}), exceso ${c.excesoEur.toFixed(2)} EUR`;
}

/** Lee un aviso del motor; null si no es de comisión mayor que lo cobrado. */
export function leerAvisoMotor(texto: string): Omit<ComisionMayor, 'txId'> | null {
  const m = texto.match(/^Comisión mayor que lo cobrado: (\S+) \(tx [^,]*, (\d{4}-\d{2}-\d{2})\), exceso ([\d.]+) EUR$/);
  return m ? { asset: m[1], fecha: m[2], excesoEur: Number(m[3]) } : null;
}

/** Texto para quien usa la app, sin identificadores internos. */
export function textoComisionMayor(c: Omit<ComisionMayor, 'txId'>): string {
  return `${c.asset}, ${fechaLegible(c.fecha)}: la comisión supera lo cobrado en ${eur(c.excesoEur)}. ` +
    'La operación queda sin valor de transmisión y ese exceso aumenta su pérdida.';
}
