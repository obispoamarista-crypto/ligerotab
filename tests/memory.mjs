// Prueba el ahorro de memoria con la visibilidad real de las pestañas.
import assert from 'node:assert/strict';
import { openChrome } from './chrome.mjs';
import { serve, suite, until, wait } from './site.mjs';

// Página pesada: DOM grande y 25 MB de datos, para medir la memoria recuperada.
const HEAVY = `<body><h1>Pesada</h1><script>window.d = Array.from({length: 25}, () => new Uint8Array(2**20).fill(7));
  for (let i = 0; i < 4000; i++) { const p = document.createElement('p'); p.textContent = 'párrafo ' + i; document.body.append(p); }</script>`;
const GALLERY = '<!doctype html><meta charset=utf-8><title>Galería</title><body><img src="/foto.jpg">';
const { port, close, hits } = await serve({
  'formulario.test': '<body><textarea id="t" autofocus></textarea>',
  'sonido.test': '<body><audio id="a" loop src="/tono.wav"></audio><script>a.play()</script>',
  ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`pesada${i}.test`, HEAVY])),
}, (req, send) => {
  // La red real tarda; sin espera, el HTML llegaría antes que el aviso de pestaña nueva.
  if (!req.headers.host.startsWith('galeria') || !/^\/(\?|$)/.test(req.url)) return false;
  const title = { 'galeriavideo.test': '<title>- YouTube</title><meta property="og:title" content="Cómo podar un olivo">', 'galeriabusca.test': '' }[req.headers.host];
  setTimeout(() => send('text/html', title === undefined ? GALLERY : `<!doctype html><meta charset=utf-8>${title}<body>x`), 80);
  return true;
});
const { ui, targets, attach, openTab, tab, sweep, memory, front, pss } = await openChrome(port);

const { test, end } = suite();
await memory({ limit: 0, minutes: 20, pressure: false, never: ['elegido.test'] });

await test('no duerme pestañas recientes', async () => {
  await openTab('inactiva.test');
  assert.equal((await sweep({})).slept, 0);
});
await test('protege texto sin enviar, sonido, videollamadas, fijadas y sitios elegidos', async () => {
  await openTab('formulario.test', { active: true });
  const form = await attach((await targets()).find(t => t.url === 'https://formulario.test/'));
  await form.run(() => document.querySelector('#t').focus());
  await form.send('Input.insertText', { text: 'un mensaje largo' });
  await front();
  await openTab('sonido.test', { active: true });
  assert.ok(await until(async () => (await tab('sonido.test')).audible, 8000), 'no llegó a sonar');
  await front();
  for (const h of ['meet.google.com', 'elegido.test']) await openTab(h);
  await openTab('fijada.test', { pinned: true });
  const r = await sweep({ after: 90 });
  assert.deepEqual([r.kept.formulario, r.kept.sonido, r.kept.llamada, r.kept.fijada, r.kept.sitio], [1, 1, 1, 1, 1], JSON.stringify(r));
  assert.equal(await form.run(() => document.querySelector('#t').value), 'un mensaje largo');
  form.close();
});
await test('durmió la inactiva, que sigue abierta y se recarga al volver', async () => {
  assert.equal((await tab('inactiva.test')).discarded, true);
  await front('inactiva.test');
  assert.ok(await until(async () => { const t = await tab('inactiva.test'); return !t.discarded && t.status === 'complete'; }));
});
await front();
await test('el proceso de fondo programa la revisión', async () => {
  assert.equal((await ui.run(() => chrome.alarms.get('memoria'))).periodInMinutes, 5);
});
await test('«Dormir las demás» recupera memoria de verdad', async () => {
  for (let i = 0; i < 8; i++) await openTab(`pesada${i}.test`);
  await wait(1500);
  const before = pss();
  const r = await sweep({ force: true });
  assert.equal(r.slept, 9, JSON.stringify(r)); // las ocho pesadas e inactiva.test
  await until(() => pss() < before - 200, 15_000);
  const after = pss();
  console.log(`    navegador completo: ${before.toFixed(0)} MB → ${after.toFixed(0)} MB (9 pestañas dormidas)`);
  assert.ok(before - after > 200);
});
await test('ráfaga: abre 30, cargan las del límite y el resto espera con su título', async () => {
  await ui.run(async () => { const ids = (await chrome.tabs.query({})).filter(t => t.url.startsWith('https:')).map(t => t.id); await chrome.tabs.remove(ids); });
  await memory({ limit: 6 });
  const from = hits.length;
  await ui.run(async () => { for (let i = 0; i < 30; i++) chrome.tabs.create({ url: `https://galeria${i}.test/`, active: false }); });
  const all = () => ui.run(async () => (await chrome.tabs.query({ url: 'https://*.test/' })).filter(t => t.url.includes('galeria')).map(t => [t.url, t.title, t.discarded]));
  assert.ok(await until(async () => { const t = await all(); return t.length === 30 && t.filter(x => x[2]).length === 24; }, 15_000), JSON.stringify((await all()).map(x => x[2])));
  assert.ok((await all()).every(([, title]) => title === 'Galería'), JSON.stringify(await all()));
  await wait(500);
  const images = hits.slice(from).filter(h => h.endsWith('/foto.jpg')).length;
  assert.equal(images, 6);
});
await test('ráfaga: al entrar en una en espera carga entera, y se duerme la menos usada', async () => {
  const from = hits.length;
  const host = (await ui.run(async () => new URL((await chrome.tabs.query({ discarded: true })).find(t => t.url.includes('galeria')).url).host));
  await front(host);
  assert.ok(await until(() => hits.slice(from).includes(`${host}/foto.jpg`)), 'no cargó la foto');
  const awake = () => ui.run(async () => (await chrome.tabs.query({ discarded: false })).filter(t => t.url.startsWith('https:')).length);
  assert.ok(await until(async () => (await awake()) === 6), `despiertas: ${await awake()}`);
  assert.equal((await tab(host)).discarded, false);
});
await test('ráfaga: entrar en una pestaña antes de que se duerma la carga entera', async () => {
  const from = hits.length;
  await ui.run(async () => { await chrome.tabs.create({ url: 'https://galeriaz.test/', active: false }); await new Promise(r => setTimeout(r, 30));
    const t = (await chrome.tabs.query({})).find(x => (x.pendingUrl || x.url).includes('galeriaz')); await chrome.tabs.update(t.id, { active: true }); });
  assert.ok(await until(() => hits.slice(from).includes('galeriaz.test/foto.jpg')));
  assert.deepEqual(await ui.run(() => chrome.declarativeNetRequest.getSessionRules()), []);
});
await test('en espera, los vídeos y las búsquedas tienen un título reconocible', async () => {
  await ui.run(() => { for (const u of ['https://galeriavideo.test/', 'https://galeriabusca.test/?search_query=gatos+negros']) chrome.tabs.create({ url: u, active: false }); });
  const titles = () => ui.run(async () => (await chrome.tabs.query({ discarded: true })).map(t => t.title));
  assert.ok(await until(async () => { const t = await titles(); return t.includes('Cómo podar un olivo - galeriavideo.test') && t.includes('gatos negros - galeriabusca.test'); }), (await titles()).join('|'));
  await ui.run(async () => { for (const t of await chrome.tabs.query({})) if (/galeria(video|busca)/.test(t.url)) await chrome.tabs.remove(t.id); });
});
await test('una pestaña dormida despierta aunque la ventana esté minimizada', async () => {
  const setWindow = state => ui.run(async s => { await chrome.windows.update((await chrome.windows.getCurrent()).id, { state: s }); }, state);
  await setWindow('minimized');
  const asleep = (await ui.run(async () => (await chrome.tabs.query({ discarded: true })).map(t => new URL(t.url).host))).filter(h => h.startsWith('galeria')).slice(-4);
  assert.equal(asleep.length, 4);
  for (const h of asleep) {
    await front(h);
    assert.ok(await until(async () => { const t = await tab(h); return !t.discarded && t.status === 'complete'; }), h);
  }
  await setWindow('normal');
});
const awake = () => ui.run(async () => (await chrome.tabs.query({ discarded: false })).filter(t => t.url.startsWith('https:')).map(t => t.url).join());
await test('solo la visible, 1 minuto: la anterior aguanta 50 segundos y duerme a los 61', async () => {
  await memory({ limit: 1, minutes: 1 });
  await front('galeria0.test');
  // Como si llevara 10 minutos a la vista: cuenta desde que se deja, no desde que se abrió.
  await ui.run(async () => { const { seen } = await chrome.storage.session.get('seen'); for (const k in seen) seen[k] -= 600_000; await chrome.storage.session.set({ seen }); });
  await front('galeria1.test');
  await sweep({ after: 50 / 60 });
  assert.equal((await tab('galeria0.test')).discarded, false);
  await sweep({ after: 61 / 60 });
  assert.equal(await awake(), 'https://galeria1.test/');
});
await test('5 segundos: duerme sola al poco de dejarla', async () => {
  await memory({ minutes: 0 });
  await front('galeria2.test');
  await wait(1500);
  assert.equal((await tab('galeria1.test')).discarded, false, 'debe haber un margen');
  assert.ok(await until(async () => (await awake()) === 'https://galeria2.test/', 9000), await awake());
});
await test('1 minuto de verdad: duerme sola sin intervenir', async () => {
  await memory({ minutes: 1 });
  await front('galeria3.test');
  await wait(45_000);
  assert.equal((await tab('galeria2.test')).discarded, false, 'durmió antes de tiempo');
  const t = Date.now();
  assert.ok(await until(async () => (await awake()) === 'https://galeria3.test/', 60_000), await awake());
  console.log(`    durmió a los ${Math.round(45 + (Date.now() - t) / 1000)} s`);
});
close();
end();
