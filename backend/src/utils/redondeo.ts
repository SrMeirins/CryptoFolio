// Redondeo de importes (#716). Único para todo el backend: sustituye a las
// copias de `Math.round(n * 100) / 100`, que fallaban en casos límite
// (1,005 daba 1 y 2,675 daba 2,67, porque 1,005 * 100 es 100,49999...) y no
// eran simétricas con los negativos (-0,005 daba -0).
//
// Mitad alejándose de cero. La corrección de épsilon es pasar el producto por
// 15 cifras significativas, que es la precisión fiable de un double: así
// 100,49999999999999 vuelve a ser 100,5 antes de redondear.
//
// El frontend tiene su copia en frontend/src/utils/redondeo.ts: son proyectos
// separados sin código compartido. Si cambias una, cambia la otra.

/** `n` redondeado a `decimales`, la mitad alejándose de cero. Nunca devuelve -0. */
export function redondear(n: number, decimales = 2): number {
  if (!Number.isFinite(n)) return n;
  const f = 10 ** decimales;
  const r = Math.round(Number((Math.abs(n) * f).toPrecision(15)));
  return (Math.sign(n) * r) / f || 0;
}

/** Importe en euros redondeado al céntimo. */
export const redondearEur = (n: number): number => redondear(n, 2);

/**
 * Redondea al céntimo una lista de importes repartiendo la diferencia
 * acumulada: cada parte es el acumulado redondeado menos el anterior, así que
 * la suma de las partes es el total redondeado (no la suma de los redondeos)
 * y cada parte se aleja menos de un céntimo de su valor.
 */
export function repartirRedondeo(valores: readonly number[]): number[] {
  let acumulado = 0;
  let previo = 0;
  return valores.map(v => {
    acumulado += v;
    const actual = redondearEur(acumulado);
    const parte = redondearEur(actual - previo);
    previo = actual;
    return parte;
  });
}
