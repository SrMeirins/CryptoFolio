import { app, BrowserWindow, dialog, Menu } from 'electron';
import path from 'path';
import { PostgresManager } from './postgres-manager';
import { BackendManager } from './backend-manager';
import { SecretsManager } from './secrets-manager';
import { loadSecretsWithRecovery, NEW_KEY_CONSEQUENCES } from './secrets-recovery';
import { databaseExists } from './shared/database-exists';
import { createSplash, setSplashStatus, closeSplash, setSplashAlwaysOnTop } from './splash';
import { createWindow } from './window';
import { registerUpdateIpcHandlers, checkForUpdateOnStartup, schedulePeriodicUpdateCheck, UpdaterDeps } from './updater';
import { findFreePort } from './shared/find-free-port';
import { BACKEND_PORT_BASE } from './shared/ports';

const isDev = process.env.NODE_ENV === 'development';

app.setName('CryptoFolio');

process.stdout.on('error', (err: NodeJS.ErrnoException) => { if (err.code !== 'EPIPE') throw err; });
process.stderr.on('error', (err: NodeJS.ErrnoException) => { if (err.code !== 'EPIPE') throw err; });

let mainWindow:   BrowserWindow | null = null;
let postgresManager: PostgresManager;
let backendManager:  BackendManager;
// Puerto real del backend, resuelto una vez en startup() — 'activate'
// (macOS) reabre ventana reusando el mismo backend ya arrancado, así que
// necesita el mismo puerto, no uno nuevo.
let backendPort = BACKEND_PORT_BASE;

// ── Seguridad: un solo proceso ──────────────────────────────────────────────
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) { app.quit(); process.exit(0); }

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

let shuttingDown = false;
let handlingStartupError = false;

async function shutdown(): Promise<void> {
  console.log('[app] Cerrando...');
  backendManager?.stop();
  await postgresManager?.stop();
}

// beforeInstall: parar backend/postgres antes de que el instalador de la
// actualización sustituya los binarios, o de salir para instalar. Marca
// shuttingDown=true para que before-quit no interfiera y deje que
// electron-updater complete su propio ciclo de quit → install → relaunch.
const updaterDeps: UpdaterDeps = {
  getMainWindow: () => mainWindow,
  beforeInstall: async () => {
    shuttingDown = true;
    await shutdown().catch(() => {});
  },
};

registerUpdateIpcHandlers(updaterDeps);

// ── Startup ─────────────────────────────────────────────────────────────────
async function startup(): Promise<void> {
  console.log('[app] Iniciando CryptoFolio...');

  // Clave de cifrado de API keys on-chain: se genera una vez y se persiste
  // (no hay .env editable por el usuario final en la app de escritorio). Se
  // carga ANTES de arrancar Postgres, que crea el clúster: así se sabe si ya
  // había una base y no se regenera una clave perdida (#730).
  const userData = app.getPath('userData');
  const secretsManager = new SecretsManager(userData, { databaseExists: databaseExists(userData) });
  let shownDialog = false;
  await loadSecretsWithRecovery(secretsManager, {
    offerNewKey: async (filePath) => {
      shownDialog = true;
      setSplashAlwaysOnTop(false);
      const { response } = await dialog.showMessageBox({
        type: 'warning',
        title: 'Falta el fichero de claves — CryptoFolio',
        message: 'No se encuentra el fichero de claves de la aplicación.',
        detail:
          `Ruta esperada: ${filePath}\n\n` +
          'Lo recomendado es cerrar y restaurar ese fichero desde una copia de seguridad.\n' +
          'Si no tienes copia, puedes empezar con una clave nueva (se te pedirá confirmación).',
        buttons: ['Cerrar', 'Empezar con una clave nueva'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      return response === 1;
    },
    confirmNewKey: async () => {
      const { response } = await dialog.showMessageBox({
        type: 'warning',
        title: 'Confirmar clave nueva — CryptoFolio',
        message: '¿Seguro que quieres empezar con una clave nueva?',
        detail: NEW_KEY_CONSEQUENCES,
        buttons: ['Cancelar', 'Sí, empezar con una clave nueva'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      return response === 1;
    },
  });
  if (shownDialog && !isDev) setSplashAlwaysOnTop(true);

  setSplashStatus('Iniciando base de datos...');
  console.log('[app] Arrancando PostgreSQL...');
  postgresManager = new PostgresManager();
  await postgresManager.start();
  console.log('[app] PostgreSQL listo.');

  setSplashStatus('Iniciando servidor...');
  console.log('[app] Arrancando backend...');
  backendPort = await findFreePort(BACKEND_PORT_BASE);
  backendManager = new BackendManager({
    port: backendPort,
    databaseUrl: postgresManager.connectionString,
    walletSyncEncryptionKey: secretsManager.walletSyncEncryptionKey,
    // Copias automáticas cifradas con la clave del equipo (#454). Sustituyen a
    // la copia semanal en JSON sin cifrar que se hacía desde aquí.
    autoBackupDir: path.join(app.getPath('userData'), 'backups', 'app'),
    onCrash: async (detail) => {
      await dialog.showMessageBox({
        type: 'error',
        title: 'Error crítico — CryptoFolio',
        message: 'El backend ha fallado inesperadamente.',
        detail,
        buttons: ['Cerrar'],
      });
      app.quit();
    },
  });
  await backendManager.start();
  console.log('[app] Backend listo.');

  setSplashStatus('');
}

// ── Ciclo de vida ───────────────────────────────────────────────────────────
app.whenReady().then(async () => {
  if (!isDev) Menu.setApplicationMenu(null);

  createSplash(isDev);

  try {
    // 1. Comprobar actualizaciones antes de levantar postgres
    setSplashStatus('Comprobando actualizaciones...');
    await checkForUpdateOnStartup(isDev, updaterDeps);
    setSplashStatus('');

    // 2. Levantar postgres + backend
    await startup();

    // 3. Crear ventana principal
    mainWindow = await createWindow(
      isDev,
      backendPort,
      () => closeSplash(),
      () => { mainWindow = null; },
    );

    // 4. Iniciar comprobaciones periódicas en segundo plano
    schedulePeriodicUpdateCheck(isDev, updaterDeps);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err ?? 'Error desconocido');
    // En consola solo el tipo y el nombre del fichero: la ruta de userData va en el diálogo, no en el log.
    const filePath = (err as { filePath?: unknown } | null)?.filePath;
    console.error('[app] Error fatal en startup:',
      typeof filePath === 'string' ? `${(err as Error).name} (${path.basename(filePath)})` : message);
    // Cerrar el splash ANTES del diálogo: el splash tiene alwaysOnTop y lo taparía.
    // El flag evita que window-all-closed dispare app.quit() mientras esperamos al usuario.
    handlingStartupError = true;
    closeSplash();
    await dialog.showMessageBox({
      type: 'error',
      title: 'Error al iniciar CryptoFolio',
      message: 'No se pudo iniciar la aplicación.',
      detail: message,
      buttons: ['Cerrar'],
    });
    app.quit();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !handlingStartupError) app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow(
      isDev,
      backendPort,
      () => closeSplash(),
      () => { mainWindow = null; },
    ).then((w) => { mainWindow = w; });
  }
});

// before-quit es síncrono en Electron — el async no se awaita.
// Usamos event.preventDefault() + app.exit() para esperar el shutdown de postgres
// antes de salir. Sin esto, el proceso muere mientras postgres sigue vivo,
// dejando un bloque de memoria compartida huérfano que impide el siguiente arranque.
app.on('before-quit', (event) => {
  if (shuttingDown) return;
  event.preventDefault();
  shuttingDown = true;
  const forceExit = setTimeout(() => app.exit(0), 8000);
  shutdown().finally(() => {
    clearTimeout(forceExit);
    app.exit(0);
  });
});
