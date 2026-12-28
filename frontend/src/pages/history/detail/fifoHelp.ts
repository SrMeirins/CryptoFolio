import { opMetaOf, type OpLike } from '../../../constants/operations'

// Ayuda «Cómo actúa el FIFO» del detalle (#556), según el tipo de operación.
// Describe lo que hace el motor (backend/src/modules/fifo/engine.ts); lo
// fiscal es orientativo, como el resto de la app.

const GLOBAL = 'El FIFO es global por activo: sale primero lo más antiguo, esté en la wallet que esté. Si ese lote está en otra wallet, la misma cantidad se reubica desde la wallet de la operación, sin efecto fiscal.'

export function fifoHelp(tx: OpLike): string[] {
  const op = tx.operation_type
  const label = opMetaOf(tx).label
  if (op === 'MARGIN_BORROW') return [
    'El préstamo de margen abre un lote al precio del día, para que el FIFO pueda usar esas unidades.',
    'Al devolverlo, el principal se consume sin efecto fiscal. Si devuelves más de lo que te prestaron, el exceso son intereses pagados en cripto: una transmisión a su valor de mercado, con su ganancia o pérdida.',
  ]
  if (op === 'MARGIN_REPAY') return [
    'La devolución consume el principal del préstamo sin efecto fiscal: devuelves lo que te prestaron.',
    `Si devuelves más, el exceso son intereses pagados en cripto: una transmisión a su valor de mercado, con ganancia o pérdida, que sigue el FIFO. La comisión de la devolución, si se paga en cripto (en el mismo activo o en otro), también lo es. En el mismo activo, el consumo con efecto incluye juntos los intereses y la comisión. ${GLOBAL}`,
  ]
  if (label === 'Permuta') return [
    'Una permuta es a la vez la transmisión de lo que entregas y la adquisición de lo que recibes, al valor de mercado del momento.',
    `Lo que entregas consume tus lotes más antiguos y tiene su ganancia o pérdida; lo que recibes abre un lote nuevo con ese valor como coste. ${GLOBAL}`,
  ]
  if (op === 'GIFT_SENT') return [
    'Una donación es una transmisión al valor de mercado del momento, aunque no recibas nada: consume tus lotes más antiguos y su resultado es ese valor menos lo que costaron.',
    GLOBAL,
  ]
  if (label === 'Venta') return [
    'Una venta consume tus lotes más antiguos del activo. El resultado es lo obtenido, menos los gastos de la venta, menos lo que costaron esos lotes con sus gastos de compra.',
    GLOBAL,
  ]
  if (label === 'Compra' || label === 'Compra EUR' || label === 'Compra cripto') return [
    'Una compra abre un lote con su fecha y su coste: lo que pagaste más la comisión.',
    'Cuando vendas, el FIFO usará primero los lotes más antiguos, y este coste es el valor de adquisición.',
  ]
  if (op === 'LOST') return ['Una pérdida consume tus lotes más antiguos sin nada a cambio: su coste es la pérdida. En Fiscal solo computa si la marcas como «Pérdida justificada», al darla de alta o en Fiscal, Operaciones.', GLOBAL]
  if (op === 'FEE' || op === 'FEE_NETWORK' || op === 'FEE_EXCHANGE') return [
    'Pagar una comisión con cripto es una transmisión: consume tus lotes más antiguos y tiene su ganancia o pérdida.',
    'Si la comisión pertenece a una compra o una venta, además cuenta como gasto de esa operación.',
  ]
  const moves = 'Un traspaso entre wallets tuyas mueve los lotes con su fecha y su coste originales: no tiene efecto fiscal.'
  if (op === 'TRANSFER_INTERNAL') return [moves]
  if ((op === 'WITHDRAW' || op === 'TRANSFER_INTERNAL') && Number(tx.comision_implicita ?? 0) > 0) return [
    moves,
    'La salida no traía su comisión de red y a la otra wallet llegó algo menos. Esa diferencia se trata como la comisión de red: es una transmisión con su ganancia o pérdida, salvo que en Ajustes hayas elegido «Sumar al coste».',
  ]
  if (op === 'WITHDRAW') return [
    moves,
    'Si la red se paga con el mismo activo, esa parte es una transmisión con su ganancia o pérdida, salvo que en Ajustes hayas elegido «Sumar al coste»: entonces pasa al coste de lo que llega.',
  ]
  if (op === 'DEPOSIT_CRYPTO' && tx.traspaso_salida_id) return [
    'Este depósito es la llegada de un traspaso desde otra wallet tuya que ya está registrado. El traspaso mueve los lotes con su fecha y su coste originales, así que el depósito no abre un lote nuevo ni cuenta como dinero aportado.',
    'Si en la wallet de origen faltaban unidades, solo esa parte abre un lote, al precio revisado del depósito o, si no lo tiene, al de mercado de ese día.',
  ]
  if (op === 'DEPOSIT_CRYPTO') return ['Un depósito desde fuera de tus wallets abre un lote al precio de mercado de ese día. Si viene de otra wallet tuya, regístralo como traspaso para conservar la fecha y el coste de la compra.']
  if (['STAKING_LOCK', 'STAKING_UNLOCK', 'LAUNCHPOOL_LOCK', 'LAUNCHPOOL_UNLOCK'].includes(op)) return ['Bloquear o desbloquear no mueve lotes: siguen en su wallet con su fecha y su coste.']
  if (op === 'FORK') return ['Un fork abre un lote del activo nuevo con coste cero: cuando lo vendas, todo lo obtenido será ganancia.']
  if (opMetaOf(tx).group === 'income') return [
    'Un rendimiento abre un lote con el valor de mercado del día como coste. Ese valor cuenta como rendimiento en Fiscal.',
    'Cuando vendas esas unidades, el resultado se calcula desde ese coste.',
  ]
  return ['Esta operación no mueve lotes FIFO: los euros y las operaciones ignoradas no tienen lotes.']
}
