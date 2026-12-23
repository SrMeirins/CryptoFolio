import { describe, expect, it } from 'vitest';
import { EXIT_COPIA_PREVIA_FALLIDA, EXIT_ESQUEMA_MAS_NUEVO, mensajeSalidaTemprana } from './backend-exit';

describe('mensajeSalidaTemprana (#729)', () => {
  it('esquema más nuevo: muestra solo el mensaje explicativo, sin volcado técnico', () => {
    const stderr = '[migrations] algo\n[FATAL] La base de datos es de una versión más nueva de CryptoFolio que esta. Instala la última.\n';
    const msg = mensajeSalidaTemprana(EXIT_ESQUEMA_MAS_NUEVO, stderr);
    expect(msg).toBe('La base de datos es de una versión más nueva de CryptoFolio que esta. Instala la última.');
    expect(msg).not.toContain('código');
  });

  it('copia previa fallida: muestra el mensaje del backend', () => {
    expect(mensajeSalidaTemprana(EXIT_COPIA_PREVIA_FALLIDA, '[FATAL] No se pudo hacer la copia. No queda espacio en el disco.'))
      .toBe('No se pudo hacer la copia. No queda espacio en el disco.');
  });

  it('otro fallo: conserva el mensaje genérico con el código y el stderr', () => {
    const msg = mensajeSalidaTemprana(1, 'boom');
    expect(msg).toContain('código 1');
    expect(msg).toContain('boom');
  });

  it('código propio sin línea [FATAL]: cae al mensaje genérico', () => {
    expect(mensajeSalidaTemprana(EXIT_ESQUEMA_MAS_NUEVO, '')).toContain('Sin detalles adicionales');
  });
});
