// Mide memoria (navegador base, pestañas, dormidas) y datos descargados. Uso: node tests/medir.mjs [pestañas]
import { openChrome } from './chrome.mjs';
import { serve, wait, until } from './site.mjs';
import { randomBytes } from 'node:crypto';

const N = Number(process.argv[2] ?? 20);
// Pesos medianos de una portada de escritorio (Web Almanac 2025), en KB. Todo del propio sitio: sin contar anuncios.
const KB = { imagen: 1059, js: 697, fuente: 139, css: 82, html: 22 };
const HEAVY = `<body><script>window.d = Array.from({length: 25}, () => new Uint8Array(2**20).fill(7));
  for (let i = 0; i < 4000; i++) { const p = document.createElement('p'); p.textContent = 'párrafo ' + i; document.body.append(p); }</script>`;
const page = `<!doctype html><meta charset=utf-8><link rel=stylesheet href="/a.css"><style>@font-face{font-family:F;src:url(/f.woff2)}body{font-family:F}</style>texto
  ${Array.from({ length: 10 }, (_, i) => `<img src="/i${i}.png">`).join('')}<script src="/a.js"></script><!--`;
let bytes = 0;
const { port } = await serve({ '*': HEAVY }, (req, send) => {
  if (req.headers.host !== 'media.test') return false;
  const out = (type, kb, prefix = '') => { const b = Buffer.concat([Buffer.from(prefix), Buffer.from(randomBytes(kb * 512).toString('hex')).subarray(prefix.length)]); bytes += b.length; send(type, b); };
  if (req.url === '/') out('text/html', KB.html, page);
  else if (req.url.startsWith('/i')) out('image/png', KB.imagen / 10 | 0);
  else if (req.url === '/f.woff2') out('font/woff2', KB.fuente);
  else if (req.url === '/a.css') out('text/css', KB.css, '/*');
  else if (req.url === '/a.js') out('text/javascript', KB.js, '//');
  else send('text/plain', '');
  return true;
});
const c = await openChrome(port);
await wait(2000);
await c.memory({ limit: 0 });
const base = c.pss();
for (const max of [false, true]) {
  await c.ui.run(m => chrome.storage.local.set({ max: m }), max);
  await wait(600);
  bytes = 0;
  await c.openTab('media.test');
  await wait(1200);
  console.log(`datos, ahorro máximo ${max ? 'sí' : 'no'}: ${(bytes / 1024).toFixed(0)} KB`);
  await c.ui.run(async () => { for (const t of await chrome.tabs.query({ url: 'https://media.test/' })) await chrome.tabs.remove(t.id); });
}
for (let i = 0; i < N; i += 5) await Promise.all(Array.from({ length: Math.min(5, N - i) }, (_, k) => c.openTab(`p${i + k}.test`)));
await wait(2000);
const awake = c.pss();
const { slept } = await c.sweep({ after: 3 });
await until(() => c.pss() < base * 1.15, 10_000);
const asleep = c.pss();
const pct = (a, b) => `${(100 * (1 - b / a)).toFixed(0)} %`;
console.log(`base ${base.toFixed(0)} MB; ${N} pestañas despiertas ${awake.toFixed(0)} MB; ${slept} dormidas ${asleep.toFixed(0)} MB`);
console.log(`ahorro total ${pct(awake, asleep)}; solo pestañas ${pct(awake - base, Math.max(0, asleep - base))}`);
process.exit(0);
