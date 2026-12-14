/**
 * Ganchos de electron-builder para el Postgres embebido de macOS (#714).
 *
 * El x64 y el arm64 se empaquetan en el mismo runner arm64 (así hay un único
 * latest-mac.yml para el actualizador), pero `npm ci` solo instala el paquete
 * opcional de la máquina. beforePack trae los dos, con la versión y la
 * integridad del lockfile, y afterPack deja en cada app solo el suyo y quita
 * los de macOS de las apps de Linux y Windows.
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

// npm y el script de enlaces del paquete no necesitan publicar nada.
function entornoSinTokens() {
  const { GH_TOKEN: _gh, GITHUB_TOKEN: _github, ...entorno } = process.env;
  return entorno;
}

const entradaDelLock = (proyecto, arch) => JSON.parse(
  fs.readFileSync(path.join(proyecto, 'package-lock.json'), 'utf8'),
).packages[`node_modules/${nombrePaquete(arch)}`];

// Un paquete a medias o de una versión anterior (node_modules de otro día) no vale.
function estaCompleto(dirPaquete, version) {
  try {
    const leer = fichero => JSON.parse(fs.readFileSync(path.join(dirPaquete, fichero), 'utf8'));
    return leer('package.json').version === version
      && fs.existsSync(binarioEn(dirPaquete))
      && leer(path.join('native', 'pg-symlinks.json'))
        .every(({ target }) => fs.existsSync(path.join(dirPaquete, target)));
  } catch {
    return false;
  }
}

function descargarConNpm(especificacion) {
  const destino = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-mac-'));
  execFileSync('npm', ['pack', especificacion, '--pack-destination', destino], {
    stdio: 'ignore',
    env: entornoSinTokens(),
  });
  return path.join(destino, fs.readdirSync(destino)[0]);
}

function instalarPaquete(proyecto, arch, descargar = descargarConNpm) {
  const nombre = nombrePaquete(arch);
  const { version, integrity } = entradaDelLock(proyecto, arch);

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
  execFileSync(process.execPath, [path.join('scripts', 'hydrate-symlinks.js')], {
    cwd: destino,
    env: entornoSinTokens(),
  });
}

function beforePack(context, descargar) {
  if (context.electronPlatformName !== 'darwin') return;
  const proyecto = context.packager.projectDir;
  // Los dos a la vez y antes de la primera app: electron-builder recorre
  // node_modules al empaquetar cada arquitectura.
  for (const arch of ARQUITECTURAS) {
    const dirPaquete = path.join(proyecto, 'node_modules', nombrePaquete(arch));
    if (!estaCompleto(dirPaquete, entradaDelLock(proyecto, arch).version)) {
      instalarPaquete(proyecto, arch, descargar);
    }
  }
}

function afterPack(context) {
  // Un empaquetado de macOS anterior en el mismo equipo deja sus paquetes en
  // node_modules y electron-builder los copiaría también en Linux y Windows.
  if (context.electronPlatformName !== 'darwin') {
    const modulos = path.join(context.appOutDir, 'resources', 'app', 'node_modules');
    for (const arch of ARQUITECTURAS) {
      fs.rmSync(path.join(modulos, nombrePaquete(arch)), { recursive: true, force: true });
    }
    return;
  }

  const arch = ARCH_BUILDER[context.arch];
  const modulos = path.join(
    context.appOutDir,
    `${context.packager.appInfo.productFilename}.app`,
    'Contents', 'Resources', 'app', 'node_modules',
  );
  if (!fs.existsSync(binarioEn(path.join(modulos, nombrePaquete(arch))))) {
    throw new Error(`La app de macOS ${arch} no lleva el binario de ${nombrePaquete(arch)}`);
  }
  const paquetes = path.join(modulos, '@embedded-postgres');
  for (const otro of fs.readdirSync(paquetes).filter(p => p !== `darwin-${arch}`)) {
    fs.rmSync(path.join(paquetes, otro), { recursive: true, force: true });
  }
}

module.exports = { beforePack, afterPack, instalarPaquete, descargarConNpm };
