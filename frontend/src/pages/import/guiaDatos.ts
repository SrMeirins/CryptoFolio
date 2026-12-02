// Guía de exportación por exchange (#549): textos y qué ilustración lleva cada paso.
// Las ilustraciones son esquemas propios, no capturas de los exchanges.

export type ExchangeGuia = 'binance' | 'bitvavo'
export type Ilustracion = 'menu' | 'exportar' | 'fechas' | 'descarga'

export interface PasoGuia { texto: string; ilustracion: Ilustracion }

export const EXCHANGE_HELP: Record<ExchangeGuia, { steps: PasoGuia[]; note: string; retiradas?: PasoGuia[] }> = {
  binance: {
    steps: [
      { texto: 'Ve a Binance > Orders > Transaction History', ilustracion: 'menu' },
      { texto: 'Pulsa el icono de exportar en la esquina superior derecha', ilustracion: 'exportar' },
      { texto: 'Selecciona Export Transaction Records', ilustracion: 'exportar' },
      { texto: 'Elige el rango de fechas y formato CSV', ilustracion: 'fechas' },
      { texto: 'Espera a que se genere y descárgalo', ilustracion: 'descarga' },
    ],
    note: 'Admite exportaciones en inglés y español.',
    // Opcional (#320): aporta la dirección de cada retiro para reconocer tus wallets.
    retiradas: [
      { texto: 'Ve a Binance > Orders > Assets History', ilustracion: 'menu' },
      { texto: 'Pulsa Export Withdrawal History', ilustracion: 'exportar' },
      { texto: 'Elige Customize dates con el mismo rango', ilustracion: 'fechas' },
      { texto: 'Formato CSV y descárgalo', ilustracion: 'descarga' },
    ],
  },
  bitvavo: {
    steps: [
      { texto: 'Ve a Bitvavo > Account > Order History / Transaction History', ilustracion: 'menu' },
      { texto: 'Pulsa el icono de exportar / descargar CSV', ilustracion: 'exportar' },
      { texto: 'Selecciona el historial completo', ilustracion: 'fechas' },
      { texto: 'Espera a que se genere y descárgalo', ilustracion: 'descarga' },
    ],
    note: 'Formato de exportación estándar de Bitvavo (Timezone, Type, Currency…).',
  },
}
