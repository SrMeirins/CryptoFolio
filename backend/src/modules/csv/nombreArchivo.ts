// Nombre de archivo de una importación (#659): se guarda sin rutas, sin
// caracteres de control y con longitud acotada. Es lo que se persiste en
// csv_imports.filename; al mostrarlo, la interfaz lo escapa como texto.

export const MAX_NOMBRE_ARCHIVO = 120;

export function normalizarNombreArchivo(original: string): string {
  // multer entrega el nombre del cliente tal cual: puede traer ../, rutas de Windows o NUL.
  const base = original.normalize('NFC').split(/[\\/]/).pop() ?? '';
  const limpio = base
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/^\.+/, '')
    .trim();
  if (limpio === '') return 'archivo.csv';
  if (limpio.length <= MAX_NOMBRE_ARCHIVO) return limpio;
  // Se conserva la extensión al recortar.
  const ext = /\.[A-Za-z0-9]{1,8}$/.exec(limpio)?.[0] ?? '';
  return limpio.slice(0, MAX_NOMBRE_ARCHIVO - ext.length) + ext;
}
