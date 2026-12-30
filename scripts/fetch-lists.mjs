// Descarga las listas de filtros más recientes a lists/. Ejecutar antes de `npm run build`.
import { mkdir, writeFile } from 'node:fs/promises';

const UBO = 'https://raw.githubusercontent.com/uBlockOrigin/uAssetsCDN/main';
export const SOURCES = {
  'easylist.txt': `${UBO}/thirdparties/easylist.txt`,
  'easyprivacy.txt': `${UBO}/thirdparties/easyprivacy.txt`,
  'easylist-cookies.txt': `${UBO}/thirdparties/easylist-cookies.txt`,
  'ubo-filters.txt': `${UBO}/filters/filters.min.txt`,
  'ubo-badware.txt': `${UBO}/filters/badware.min.txt`,
  'ubo-quickfixes.txt': `${UBO}/filters/quick-fixes.min.txt`,
  'ubo-unbreak.txt': `${UBO}/filters/unbreak.min.txt`,
  'ubo-privacy.txt': `${UBO}/filters/privacy.min.txt`,
  'ubo-cookies.txt': `${UBO}/filters/annoyances-cookies.txt`,
  'spanish.txt': 'https://raw.githubusercontent.com/AdguardTeam/FiltersRegistry/master/platforms/extension/ublock/filters/9.txt',
};

const dir = new URL('../lists/', import.meta.url);
await mkdir(dir, { recursive: true });
for (const [name, url] of Object.entries(SOURCES)) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  const text = await res.text();
  if (text.length < 10_000) throw new Error(`${name}: respuesta sospechosamente corta`);
  await writeFile(new URL(name, dir), text);
  console.log(`${name}: ${(text.length / 1024).toFixed(0)} KB`);
}
