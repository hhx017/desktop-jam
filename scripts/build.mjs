// Baut die Windows-App: npm run dist
// Ergebnis: dist/Desktop Jam-win32-x64/DesktopJam.exe
import { packager } from '@electron/packager';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const [appPath] = await packager({
  dir: root,
  name: 'Desktop Jam',
  executableName: 'DesktopJam',
  platform: 'win32',
  arch: 'x64',
  out: path.join(root, 'dist'),
  overwrite: true,
  asar: true,
  prune: true, // Entwicklungs-Werkzeuge nicht mit einpacken
  icon: path.join(root, 'build', 'icon.ico'),
  // Der Loopback-Helfer wird als eigene Datei neben die App gelegt (nicht ins Archiv)
  extraResource: [path.join(root, 'native', 'loopback-helper', 'publish', 'loopback-helper.exe')],
  ignore: [
    /^\/dist($|\/)/,
    /^\/native($|\/)/,
    /^\/scripts($|\/)/,
    /^\/test($|\/)/,
    /^\/Claude outputs($|\/)/,
    /^\/README\.md$/,
    /^\/\.gitignore$/,
    /^\/build-exe\.bat$/,
    /^\/(build-log|build-result|debug-log)\.txt$/,
  ],
  win32metadata: {
    CompanyName: 'Elias Thamm',
    ProductName: 'Desktop Jam',
    FileDescription: 'Desktop Jam',
  },
});

console.log(`\nFertig. Die App liegt hier:\n  ${path.join(appPath, 'DesktopJam.exe')}`);
console.log('Zum Weitergeben den ganzen Ordner als ZIP verschicken (die .exe braucht die Dateien daneben).');
