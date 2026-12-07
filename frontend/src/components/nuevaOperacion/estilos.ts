// Clases comunes del diálogo «Nueva operación» (#551, quinta ronda).

/** Objetivo táctil: 32 px de alto en escritorio y 44 px en móvil. */
export const TACTIL = 'min-h-8 max-sm:min-h-11'

/** Acción en forma de enlace (Ahora, Usar total, Más datos...), con objetivo táctil. */
export const ENLACE = `inline-flex items-center ${TACTIL} text-sm font-medium text-brand-ink rounded-md px-1.5 hover:underline focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-40 disabled:no-underline`

/**
 * Campos del formulario: fondo propio y borde con contraste de 3:1 sobre la
 * tarjeta, en los dos temas (en el claro parecían deshabilitados).
 */
export const CAMPO = 'bg-background-secondary border-fg-subtle/70 hover:border-fg-subtle'

/** Campo con un aviso que no bloquea (p. ej. saldo insuficiente): borde de aviso. */
export const CAMPO_AVISO = 'border-warning hover:border-warning'
