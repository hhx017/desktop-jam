// Erzeugt die lokal mitgepackte Filter-Engine für den experimentellen
// YouTube-Request-Blocker. Das Skript läuft nur beim Bauen – niemals beim
// Start der App. Die daraus entstehende Datei wird mit in die EXE gepackt.
//
//   npm run build:engine          # neu bauen, wenn Datei fehlt/älter als 7 Tage
//   npm run build:engine -- --force
//
// Die Filterlisten stammen aus dem Ghostery-Paket (EasyList, EasyPrivacy,
// uBlock Origin). Zur Laufzeit werden keine Listen mehr abgerufen.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { ElectronBlocker } = require('@ghostery/adblocker-electron');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.join(root, 'assets', 'adblocker-engine.bin');
const force = process.argv.includes('--force');
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

async function fresh() {
  try {
    const stat = await fs.stat(target);
    return stat.size > 0 && Date.now() - stat.mtimeMs < MAX_AGE_MS;
  } catch {
    return false;
  }
}

if (!force && await fresh()) {
  console.log(`Filter-Engine ist aktuell: ${path.relative(root, target)}`);
  process.exit(0);
}

console.log('Baue lokale Filter-Engine (EasyList, EasyPrivacy, uBlock Origin) …');
const blocker = await ElectronBlocker.fromPrebuiltAdsAndTracking(fetch);
const serialized = blocker.serialize();
const bytes = Buffer.from(serialized.buffer, serialized.byteOffset, serialized.byteLength);

await fs.mkdir(path.dirname(target), { recursive: true });
await fs.writeFile(target, bytes);
console.log(`Fertig: ${path.relative(root, target)} (${bytes.length.toLocaleString('de-DE')} Bytes)`);
