// Abre Chromium con Ligeroweb y lo maneja por CDP. Playwright no sirve aquí: finge que todas las pestañas están a la vista.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { until, wait } from './site.mjs';

const EXT = fileURLToPath(new URL('../dist/chromium', import.meta.url));

export async function openChrome(port) {
const profile = mkdtempSync(join(tmpdir(), 'ligero-mem-'));
// --disable-field-trial-config: el Chromium de pruebas activa experimentos que el navegador publicado no trae;
// uno de ellos retiene el proceso de las pestañas dormidas y falsea la medida.
const chrome = spawn(process.env.CHROME ?? '/usr/bin/google-chrome', ['--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-port=0',
  `--load-extension=${EXT}`, '--no-proxy-server', '--no-first-run', '--disable-field-trial-config', '--disable-component-update', '--ignore-certificate-errors',
  '--autoplay-policy=no-user-gesture-required', `--host-resolver-rules=MAP * 127.0.0.1:${port}`, 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => chrome.kill());

let debug;
assert.ok(await until(() => { try { debug = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; return !!debug; } catch { return false; } }, 10_000));
const targets = async () => (await fetch(`http://127.0.0.1:${debug}/json/list`)).json();
async function attach(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  let n = 0;
  const waiting = new Map();
  ws.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.id) { const [ok, no] = waiting.get(m.id); m.error ? no(new Error(m.error.message)) : ok(m.result); } };
  const send = (method, params = {}) => new Promise((ok, no) => { waiting.set(++n, [ok, no]); ws.send(JSON.stringify({ id: n, method, params })); });
  const run = async (fn, arg) => {
    const r = await send('Runtime.evaluate', { expression: `(${fn})(${JSON.stringify(arg)})`, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  return { send, run, close: () => ws.close() };
}
let sw;
// Chrome trae otras extensiones internas: se elige la que se llama Ligeroweb.
assert.ok(await until(async () => {
  for (const t of (await targets()).filter(x => x.type === 'service_worker' && x.url.endsWith('/background.js'))) {
    const s = await attach(t);
    if (await s.run(() => globalThis.chrome?.runtime?.getManifest().short_name) === 'Ligeroweb') { sw = t; s.close(); return true; }
    s.close();
  }
  return false;
}, 20_000), 'no arrancó la extensión');
const id = new URL(sw.url).host;
await fetch(`http://127.0.0.1:${debug}/json/new?chrome-extension://${id}/popup.html`, { method: 'PUT' });
await until(async () => (await targets()).some(t => t.url.endsWith('/popup.html')));
const ui = await attach((await targets()).find(t => t.url.endsWith('/popup.html')));
await until(() => ui.run(() => document.readyState === 'complete'));

const openTab = async (host, props = {}) => {
  await ui.run(async ([host, props]) => { await chrome.tabs.create({ url: `https://${host}/`, active: false, ...props }); }, [host, props]);
  assert.ok(await until(async () => (await tab(host))?.status === 'complete'), `${host} no cargó`);
};
const tab = host => ui.run(async h => (await chrome.tabs.query({})).find(t => t.url === `https://${h}/`), host);
const sweep = opts => ui.run(async o => (await import('./memory.js')).sweep({ ...o, ...(o.after ? { now: Date.now() + o.after * 60_000 } : {}) }), opts);
const memory = patch => ui.run(async p => { const { memory = {} } = await chrome.storage.local.get('memory'); await chrome.storage.local.set({ memory: { ...memory, ...p } }); }, patch);
const front = async host => {
  await ui.run(async h => { const t = (await chrome.tabs.query({})).find(x => (h ? x.url === `https://${h}/` : x.url.endsWith('/popup.html'))); await chrome.tabs.update(t.id, { active: true }); }, host);
  await wait(250);
};
const pss = () => {
  let kb = 0;
  for (const p of readdirSync('/proc').filter(x => /^\d+$/.test(x))) {
    try { if (readFileSync(`/proc/${p}/cmdline`, 'utf8').includes(profile)) kb += +/^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${p}/smaps_rollup`, 'utf8'))[1]; } catch {}
  }
  return kb / 1024;
};

return { ui, targets, attach, openTab, tab, sweep, memory, front, pss };
}
