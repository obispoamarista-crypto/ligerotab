// Mide memoria y datos al abrir muchas pestañas de vídeo e imágenes a la vez. Uso: node tests/rafaga.mjs [pestañas] [límite, 0 = ninguno]
import { openChrome } from './chrome.mjs';
import { serve, until, wait } from './site.mjs';

const N = Number(process.argv[2] ?? 100), LIMIT = Number(process.argv[3] ?? 10);
const photo = Buffer.alloc(100 * 1024, 1);
const page = `<!doctype html><meta charset=utf-8><title>Vídeo</title><body>${Array.from({ length: 20 }, (_, i) => `<img src="/i${i}">`).join('')}
<script src="/app"></script>`;
const app = `window.d = Array.from({length: 25}, () => new Uint8Array(2**20).fill(7));
for (let i = 0; i < 4000; i++) { const p = document.createElement('p'); p.textContent = 'x' + i; document.body.append(p); }`;
let bytes = 0;
const { port } = await serve({}, (req, send) => {
  const [type, body] = req.url === '/' ? ['text/html', page] : req.url === '/app' ? ['text/javascript', app] : ['image/png', photo];
  setTimeout(() => { bytes += body.length; send(type, body); }, 80);
  return true;
});
const c = await openChrome(port);
await c.memory({ limit: LIMIT, minutes: 120, pressure: false });
await wait(1500);
const base = c.pss();
bytes = 0;
let peak = 0;
await c.ui.run(async n => { for (let i = 0; i < n; i++) chrome.tabs.create({ url: `https://v${i}.test/`, active: false }); }, N);
const state = () => c.ui.run(async () => { const t = (await chrome.tabs.query({})).filter(x => x.url.startsWith('https:')); return { loaded: t.filter(x => x.status === 'complete' && !x.discarded).length, waiting: t.filter(x => x.discarded).length }; });
let s;
const start = Date.now();
await until(async () => { peak = Math.max(peak, c.pss()); s = await state(); return s.loaded + s.waiting >= N; }, 45_000);
const ms = Date.now() - start;
await wait(2500);
const end = c.pss();
peak = Math.max(peak, end);
console.log(`límite ${LIMIT || 'ninguno'}: ${N} pestañas en ${(ms / 1000).toFixed(1)} s, ${s.loaded} despiertas y ${s.waiting} en espera; base ${base.toFixed(0)} MB, pico ${peak.toFixed(0)} MB, al final ${end.toFixed(0)} MB; ${(bytes / 2 ** 20).toFixed(1)} MB descargados`);
process.exit(0);
