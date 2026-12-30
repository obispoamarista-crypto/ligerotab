// Pregunta al navegador qué expresiones regulares admite y guarda las rechazadas para que build.mjs las omita.
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch } from '../tests/launch.mjs';

const file = new URL('regex-no-soportadas.json', import.meta.url);
const dir = new URL('../dist/chromium/rules/', import.meta.url);
const regexes = new Map();
for (const f of await readdir(dir)) for (const r of JSON.parse(await readFile(new URL(f, dir), 'utf8'))) {
  if (r.condition.regexFilter) regexes.set(r.condition.regexFilter, { regex: r.condition.regexFilter, isCaseSensitive: !!r.condition.isUrlFilterCaseSensitive });
}
// Una regla inválida impide cargar Ligeroweb, así que se consulta desde una extensión mínima.
const probe = await mkdtemp(join(tmpdir(), 'regex-'));
await writeFile(join(probe, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'regex', version: '1', permissions: ['declarativeNetRequest'], background: { service_worker: 'b.js' } }));
await writeFile(join(probe, 'b.js'), '');
const { context, worker } = await launch({ extension: probe, wait: false });
const bad = await worker.evaluate(async list => {
  const out = [];
  for (const o of list) if (!(await chrome.declarativeNetRequest.isRegexSupported(o)).isSupported) out.push(o.regex);
  return out;
}, [...regexes.values()]);
await context.close();
const old = await readFile(file, 'utf8').then(JSON.parse, () => []);
await writeFile(file, JSON.stringify([...new Set([...old, ...bad])].sort(), null, 1));
console.log(`${bad.length} de ${regexes.size} expresiones no admitidas`);
