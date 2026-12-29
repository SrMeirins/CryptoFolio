import { SecretsFileMissingError, type SecretsManager } from './secrets-manager';

/** Respuesta del usuario en cada paso del diálogo; main.ts la obtiene con `dialog`. */
export interface SecretsRecoveryPrompts {
  /** Primer diálogo: ruta y recomendación de restaurar. true = «Empezar con una clave nueva». */
  offerNewKey(filePath: string): Promise<boolean>;
  /** Segunda confirmación, con las consecuencias. true = confirma. */
  confirmNewKey(): Promise<boolean>;
}

export const NEW_KEY_CONSEQUENCES =
  'Las claves de servicio guardadas (proveedores y exchanges) y las copias de seguridad ' +
  'automáticas cifradas con la clave anterior dejarán de poder leerse, y tendrás que volver a ' +
  'introducir las claves. Los datos de la cartera (operaciones, wallets, ajustes) no se pierden: ' +
  'están en la base de datos y no dependen de esta clave.';

/**
 * Carga la clave. Si falta el fichero con datos previos, deja elegir al usuario:
 * cerrar (por defecto, se relanza el error) o empezar con una clave nueva tras doble confirmación.
 */
export async function loadSecretsWithRecovery(
  manager: SecretsManager,
  prompts: SecretsRecoveryPrompts,
): Promise<void> {
  try {
    manager.loadOrCreate();
  } catch (e) {
    if (!(e instanceof SecretsFileMissingError)) throw e;
    if (!(await prompts.offerNewKey(e.filePath)) || !(await prompts.confirmNewKey())) throw e;
    manager.createNewKey();
  }
}
