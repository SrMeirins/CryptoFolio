/**
 * Ganchos de electron-builder para el Postgres embebido de macOS (#714).
 *
 * El x64 y el arm64 se empaquetan en el mismo runner arm64 (así hay un único
 * latest-mac.yml para el actualizador), pero `npm ci` solo instala el paquete
 * opcional de la máquina. beforePack trae los dos, con la versión y la
 * integridad del lockfile, y afterPack deja en cada app solo el suyo.
 */
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ARQUITECTURAS = ['x64', 'arm64'];
// Valores del enum Arch de electron-builder.
const ARCH_BUILDER = { 1: 'x64', 3: 'arm64' };

const nombrePaquete = arch => `@embedded-postgres/darwin-${arch}`;
const binarioEn = dirPaquete => path.join(dirPaquete, 'native', 'bin', 'postgres');

function descargarConNpm(especificacion) {
  const destino = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-mac-'));
  execFileSync('npm', ['pack', especificacion, '--pack-destination', destino], { stdio: 'ignore' });
  return path.join(destino, fs.readdirSync(destino)[0]);
}

function instalarPaquete(proyecto, arch, descargar = descargarConNpm) {
  const nombre = nombrePaquete(arch);
  const lock = JSON.parse(fs.readFileSync(path.join(proyecto, 'package-lock.json'), 'utf8'));
  const { version, integrity } = lock.packages[`node_modules/${nombre}`];

  const tarball = descargar(`${nombre}@${version}`);
  const calculada = `sha512-${createHash('sha512').update(fs.readFileSync(tarball)).digest('base64')}`;
  if (calculada !== integrity) {
    throw new Error(`${nombre}@${version}: la integridad de la descarga no coincide con la del lockfile`);
  }

  const destino = path.join(proyecto, 'node_modules', nombre);
  fs.rmSync(destino, { recursive: true, force: true });
  fs.mkdirSync(destino, { recursive: true });
  execFileSync('tar', ['-xzf', tarball, '-C', destino, '--strip-components=1']);
  // Su postinstall: recrea los enlaces de las bibliotecas, que npm no empaqueta.
  execFileSync(process.execPath, [path.join('scripts', 'hydrate-symlinks.js')], { cwd: destino });
}

function beforePack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const proyecto = context.packager.projectDir;
  // Los dos a la vez y antes de la primera app: electron-builder recorre
  // node_modules al empaquetar cada arquitectura.
  for (const arch of ARQUITECTURAS) {
    if (!fs.existsSync(binarioEn(path.join(proyecto, 'node_modules', nombrePaquete(arch))))) {
      instalarPaquete(proyecto, arch);
    }
  }
}

function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const arch = ARCH_BUILDER[context.arch];
  const modulos = path.join(
    context.appOutDir,
    `${context.packager.appInfo.productFilename}.app`,
    'Contents', 'Resources', 'app', 'node_modules',
  );
  if (!fs.existsSync(binarioEn(path.join(modulos, nombrePaquete(arch))))) {
    throw new Error(`La app de macOS ${arch} no lleva el binario de ${nombrePaquete(arch)}`);
  }
  for (const otra of ARQUITECTURAS.filter(a => a !== arch)) {
    fs.rmSync(path.join(modulos, nombrePaquete(otra)), { recursive: true, force: true });
  }
}

module.exports = { beforePack, afterPack, instalarPaquete };
