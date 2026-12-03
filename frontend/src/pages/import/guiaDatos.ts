// Guía de exportación por exchange (#549): textos y qué ilustración lleva cada paso.
// Las ilustraciones son esquemas propios, no capturas de los exchanges.

export type ExchangeGuia = 'binance' | 'bitvavo'
export type Ilustracion = 'menu' | 'exportar' | 'fechas' | 'descarga'

export interface PasoGuia { texto: string; ilustracion: Ilustracion }

export const EXCHANGE_HELP: Record<ExchangeGuia, { steps: PasoGuia[]; note: string; retiradas?: PasoGuia[] }> = {
  binance: {
    steps: [
      { texto: 'En Binance, abre «Orders» y después «Transaction History»', ilustracion: 'menu' },
      { texto: 'Pulsa el icono de exportar, arriba a la derecha', ilustracion: 'exportar' },
      { texto: 'Elige «Export Transaction Records»', ilustracion: 'exportar' },
      { texto: 'Marca las fechas que te faltan y el formato CSV', ilustracion: 'fechas' },
      { texto: 'Cuando esté listo, descárgalo y súbelo aquí', ilustracion: 'descarga' },
    ],
    note: 'Sirve el archivo tal como lo descargas, en inglés o en español.',
    // Opcional (#320): aporta la dirección de cada retiro para reconocer tus wallets.
    retiradas: [
      { texto: 'En Binance, abre «Orders» y después «Assets History»', ilustracion: 'menu' },
      { texto: 'Pulsa «Export Withdrawal History»', ilustracion: 'exportar' },
      { texto: 'En «Customize dates», marca las mismas fechas', ilustracion: 'fechas' },
      { texto: 'Elige CSV y descárgalo', ilustracion: 'descarga' },
    ],
  },
  bitvavo: {
    steps: [
      { texto: 'En Bitvavo, abre tu cuenta y después «Transaction History»', ilustracion: 'menu' },
      { texto: 'Pulsa el botón de descargar en CSV', ilustracion: 'exportar' },
      { texto: 'Elige todo el historial', ilustracion: 'fechas' },
      { texto: 'Cuando esté listo, descárgalo y súbelo aquí', ilustracion: 'descarga' },
    ],
    note: 'Sirve el archivo tal como lo descarga Bitvavo, sin abrirlo ni editarlo.',
  },
}
