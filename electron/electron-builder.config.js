/**
 * electron-builder configuration
 * Docs: https://www.electron.build/configuration/configuration
 */

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'com.cryptofolio.app',
  productName: 'CryptoFolio',
  copyright: `Copyright © ${new Date().getFullYear()} CryptoFolio`,

  // Archivos del proceso Electron (main + preload compilados).
  // compiled/ está gitignoreado (no es código fuente) pero sí debe
  // incluirse en el paquete final — se genera con `npm run build` antes
  // de empaquetar (en CI o en local).
  files: [
    'compiled/**/*',
    'assets/**/*',
    'node_modules/**/*',
    'package.json',
  ],

  // Recursos adicionales copiados fuera del asar (accesibles en runtime)
  extraResources: [
    {
      // Backend compilado
      from: '../backend/dist',
      to:   'backend/dist',
      filter: ['**/*'],
    },
    {
      // Dependencias del backend
      from: '../backend/node_modules',
      to:   'backend/node_modules',
      filter: ['**/*', '!**/*.md', '!**/test/**', '!**/.bin/**'],
    },
    {
      // Frontend buildeado (HTML/JS/CSS estáticos)
      from: '../frontend/dist',
      to:   'frontend/dist',
      filter: ['**/*'],
    },
    {
      // Migraciones SQL para que el backend las ejecute en modo standalone
      from: '../backend/src/db',
      to:   'backend/src/db',
      // legado/: puente para bases anteriores a la versión 1.0 (migrations/legado/README.md)
      filter: ['*.sql', 'migrations/*.sql', 'migrations/legado/*.sql'],
    },
  ],

  asar: false,

  // macOS: cada app con el Postgres embebido de su arquitectura (#714).
  beforePack: require('./packaging/mac-postgres').beforePack,
  afterPack: require('./packaging/mac-postgres').afterPack,

  // ── Plataformas ────────────────────────────────────────────────────────────
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    icon: 'assets/icon.ico',
    // certificateFile: process.env.CSC_LINK,  // descomenta cuando tengas cert
    // certificatePassword: process.env.CSC_KEY_PASSWORD,
  },

  nsis: {
    oneClick: false,
    perMachine: false,         // El usuario puede instalar sin admin
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'CryptoFolio',
    installerIcon: 'assets/icon.ico',
    uninstallerIcon: 'assets/icon.ico',
    license: '../LICENSE',
    include: 'assets/installer.nsh',   // hooks: auto-kill procesos antes de instalar
  },

  mac: {
    target: [
      { target: 'dmg',  arch: ['x64', 'arm64'] },
      { target: 'zip',  arch: ['x64', 'arm64'] },
    ],
    icon: 'assets/icon.icns',
    category: 'public.app-category.finance',
    hardenedRuntime: true,
    entitlements: 'assets/entitlements.mac.plist',
    entitlementsInherit: 'assets/entitlements.mac.plist',
    // notarize: { teamId: process.env.APPLE_TEAM_ID },  // descomenta con cuenta Developer
  },

  dmg: {
    title: 'CryptoFolio ${version}',
    icon: 'assets/icon.icns',
    contents: [
      { x: 130, y: 220, type: 'file' },
      { x: 410, y: 220, type: 'link', path: '/Applications' },
    ],
  },

  linux: {
    target: [
      { target: 'deb', arch: ['x64'] },
    ],
    icon: 'assets/',
    category: 'Finance',
    maintainer: 'CryptoFolio',
    description: 'Gestión de portfolio y fiscalidad crypto para España',
    // Electron/Chromium reporta WM_CLASS = "cryptofolio" (productName en minúsculas).
    // StartupWMClass debe coincidir exactamente (case-sensitive) para que GNOME
    // asocie la ventana al .desktop y muestre el logo en el dock.
    // electron-builder 26 agrupa las claves de [Desktop Entry] bajo `entry` (#205).
    desktop: {
      entry: { StartupWMClass: 'cryptofolio' },
    },
  },

  // ── Publicación en GitHub Releases ─────────────────────────────────────────
  publish: {
    provider: 'github',
    owner: 'SrMeirins',        // ← tu usuario de GitHub
    repo: 'CryptoFolio',
    releaseType: 'draft',
  },

  // Directorio de salida de los instaladores
  directories: {
    output: '../releases',
    buildResources: 'assets',
  },
};
