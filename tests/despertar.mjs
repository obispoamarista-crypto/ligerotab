// Mide cuánto tarda en verse una pestaña dormida al entrar en ella, frente a una que seguía despierta.
import { openChrome } from './chrome.mjs';
import { serve, until, wait } from './site.mjs';

const RTT = 80; // ms por respuesta, como una conexión doméstica normal
const photo = Buffer.alloc(100 * 1024, 1);
const page = `<!doctype html><meta charset=utf-8><title>Vídeo</title><body><h1>Vídeo</h1>${Array.from({ length: 20 }, (_, i) => `<img src="/i${i}">`).join('')}<script src="/app"></script>`;
const app = `window.d = Array.from({length: 25}, () => new Uint8Array(2**20).fill(7));
for (let i = 0; i < 4000; i++) { const p = document.createElement('p'); p.textContent = 'x' + i; document.body.append(p); }`;
const { port } = await serve({}, (req, send) => {
  const [type, body] = req.url === '/' ? ['text/html', page] : req.url === '/app' ? ['text/javascript', app] : ['image/png', photo];
  setTimeout(() => send(type, body), RTT);
  return true;
});
const c = await openChrome(port);
await c.memory({ limit: 1, pressure: false });
const N = 12;
await c.ui.run(async n => { for (let i = 0; i < n; i++) chrome.tabs.create({ url: `https://v${i}.test/`, active: false }); }, N);
await until(async () => (await c.ui.run(async () => (await chrome.tabs.query({ discarded: true })).length)) === N, 15_000);
const first = [], full = [];
for (let i = 0; i < N; i++) {
  const url = `https://v${i}.test/`;
  const t0 = await c.ui.run(async u => { const t = (await chrome.tabs.query({})).find(x => x.url === u); const now = Date.now(); await chrome.tabs.update(t.id, { active: true }); return now; }, url);
  await until(async () => { const t = await c.tab(`v${i}.test`); return !t.discarded && t.status === 'complete'; }, 8000);
  await wait(200);
  const p = await c.attach((await c.targets()).find(t => t.url === url));
  const m = await p.run(() => ({ o: performance.timeOrigin, fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime, load: performance.getEntriesByType('navigation')[0].loadEventEnd }));
  p.close();
  if (m.fcp) first.push(m.o + m.fcp - t0);
  full.push(m.o + m.load - t0);
}
const show = a => { a.sort((x, y) => x - y); return `mediana ${Math.round(a[a.length >> 1])} ms, peor ${Math.round(a.at(-1))} ms (${a.length} pestañas)`; };
console.log(`primer contenido: ${show(first)}\ncarga completa: ${show(full)}`);
process.exit(0);
