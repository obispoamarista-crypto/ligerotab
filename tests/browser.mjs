// Prueba la extensión compilada en Chromium, con páginas locales que imitan sitios reales.
import assert from 'node:assert/strict';
import { launch } from './launch.mjs';
import { serve, suite, until, wait } from './site.mjs';

const PAGES = {
  'noticias.test': `<body><h1>Noticias</h1>
    <div id="AdvertPanel">anuncio genérico</div><div class="contenido">texto</div>
    <script src="https://securepubads.g.doubleclick.net/tag/js/gpt.js"></script>
    <script src="https://www.google-analytics.com/analytics.js"></script>
    <script src="https://pixel.quantserve.com/pixel.js"></script>
    <script src="/propio.js"></script>
    <a id="pop" href="https://1betandgonow.com/x" target="_blank">emergente</a>
    <a id="okpop" href="https://otra.test/" target="_blank">normal</a>`,
  'revista.test': `<style>@font-face{font-family:F;src:url(/peso-fuente.woff2)}body{font-family:F}</style><body>texto<img src="/peso-imagen.jpg"><video src="/peso-video.mp4" preload="auto"></video><script src="/peso-script.js"></script>`,
  'pixabay.com': `<body><div class="container--DMtvg"><div class="DwxX" id="franja"><div class="qQd"><span>Sponsored Images iStock</span></div><div><div><div><img src="https://media.istockphoto.com/a.jpg"></div></div></div></div>
    <div class="results--I"><div class="column--u"><div class="cell--uzyOP" id="patrocinada"><div class="container--s"><div><div><div><img src="https://media.istockphoto.com/b.jpg"></div></div></div></div></div>
    <div class="cell--uzyOP" id="foto"><div class="container--s"><img src="https://cdn.pixabay.com/c.jpg">foto</div></div></div></div></div>`,
  'bing.com': `<body><p class="ta_c">Sponsored</p><p class="ta_c">Resultado</p>`,
  'timesofindia.indiatimes.com': `<body><script>var nsShowMaxCount = 5; document.title = String(nsShowMaxCount)</script>`,
  'www.youtube.com': `<body><script>
    var ytInitialPlayerResponse = { videoDetails: { title: 'v' }, adPlacements: [1], playerAds: [1], adSlots: [1] };
    document.title = JSON.stringify([ytInitialPlayerResponse.videoDetails?.title ?? null, ytInitialPlayerResponse.adPlacements ?? null, ytInitialPlayerResponse.adSlots ?? null]);</script>`,
};
const { hits, port, close } = await serve(PAGES);
const { test, end } = suite();
const { context, worker, id } = await launch({ port });
context.setDefaultTimeout(8000);

const visible = (p, sel) => p.locator(sel).first().isVisible();
const open = async url => { const p = await context.newPage(); await p.goto(url); return p; };
const news = await open('https://noticias.test/');
await test('bloquea anuncios y rastreadores, y deja pasar lo propio', async () => {
  assert.deepEqual(await news.evaluate(() => window.cargados), ['noticias.test']);
  assert.ok(!hits.some(h => /doubleclick|quantserve|google-analytics/.test(h)), hits.join());
});
await test('sustituye analytics.js por una versión inofensiva', async () => {
  assert.equal(await news.evaluate(() => typeof window.ga), 'function');
});
await test('oculta anuncios genéricos y no el contenido', async () => {
  assert.ok(await until(async () => !(await visible(news, '#AdvertPanel'))));
  assert.ok(await visible(news, '.contenido'));
});
await test('oculta anuncios añadidos después de cargar', async () => {
  await news.evaluate(() => { const d = document.createElement('div'); d.id = 'Advertisement1'; d.textContent = 'x'; document.body.append(d); });
  assert.ok(await until(async () => !(await visible(news, '#Advertisement1'))));
});
await test('Pixabay: quita lo patrocinado de iStock y deja las fotos', async () => {
  const p = await open('https://pixabay.com/');
  assert.ok(await until(async () => !(await visible(p, '#franja')) && !(await visible(p, '#patrocinada'))));
  assert.ok(await visible(p, '#foto'));
  assert.ok(!hits.some(h => h.startsWith('media.istockphoto.com')) && hits.includes('cdn.pixabay.com/c.jpg'));
  await p.close();
});
await test('aplica filtros por texto', async () => {
  const p = await open('https://bing.com/');
  assert.ok(await until(async () => !(await p.getByText('Sponsored').isVisible())));
  assert.ok(await p.getByText('Resultado').isVisible());
  await p.close();
});
await test('scriptlets: sitio conocido, antes que los scripts de la página (YouTube simulado)', async () => {
  const p = await open('https://www.youtube.com/');
  assert.equal(await p.title(), '["v",null,null]');
  await p.close();
});
await test('scriptlets: un sitio nuevo queda aprendido y funciona en la siguiente visita', async () => {
  const p = await open('https://timesofindia.indiatimes.com/');
  const first = await p.title();
  assert.ok(await until(() => worker.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).some(s => s.matches.includes('*://timesofindia.indiatimes.com/*')))));
  await p.reload();
  assert.equal(await p.title(), '0');
  console.log(`    (primera visita: ${first === '0' ? 'también a tiempo' : 'llegó tarde al script en línea'})`);
  await p.close();
});
await test('cierra ventanas emergentes publicitarias y respeta las normales', async () => {
  await news.evaluate(() => document.querySelector('#pop').click());
  await news.evaluate(() => document.querySelector('#okpop').click());
  assert.ok(await until(() => context.pages().some(p => p.url() === 'https://otra.test/')));
  assert.ok(await until(() => !context.pages().some(p => p.url().includes('1betandgonow'))));
  await context.pages().find(p => p.url() === 'https://otra.test/').close();
});
await test('el selector visual oculta un elemento y lo recuerda', async () => {
  await news.bringToFront();
  await worker.evaluate(async () => {
    const t = (await chrome.tabs.query({})).find(x => x.url === 'https://noticias.test/');
    await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['picker.js'] });
  });
  const box = await news.locator('.contenido').boundingBox();
  await news.mouse.move(box.x + 20, box.y + 5);
  await news.mouse.click(box.x + 20, box.y + 5);
  await news.screenshot({ path: process.env.SHOTS ? `${process.env.SHOTS}/selector.png` : undefined });
  // La barra está en un shadow root cerrado: se pulsa por posición, avanzando con el tabulador.
  await news.keyboard.press('Tab');
  for (let i = 0; i < 12 && await visible(news, '.contenido'); i++) {
    const isPicker = await news.evaluate(() => document.activeElement?.parentElement === document.documentElement);
    if (isPicker) { await news.keyboard.press('Enter'); await wait(200); break; }
    await news.keyboard.press('Tab');
  }
  assert.ok(await until(async () => !(await visible(news, '.contenido'))), 'sigue visible');
  await news.reload();
  assert.ok(await until(async () => !(await visible(news, '.contenido'))), 'no lo recordó');
  await worker.evaluate(() => chrome.storage.local.set({ hidden: {} }));
});
await test('pausar un sitio lo deja intacto y reactivarlo vuelve a bloquear', async () => {
  await worker.evaluate(() => chrome.storage.local.set({ paused: ['noticias.test'] }));
  await wait(500);
  await news.reload();
  assert.equal((await news.evaluate(() => window.cargados)).length, 4, `peticiones: ${hits.slice(-6)}`);
  await wait(400);
  assert.ok(await visible(news, '#AdvertPanel'));
  await worker.evaluate(() => chrome.storage.local.set({ paused: [] }));
  await wait(500);
  await news.reload();
  assert.deepEqual(await news.evaluate(() => window.cargados), ['noticias.test']);
});

await test('ahorro máximo: quita imágenes, vídeos y fuentes, y respeta los sitios elegidos', async () => {
  const load = async () => {
    const from = hits.length;
    const p = await open('https://revista.test/');
    await wait(400);
    await p.close();
    return hits.slice(from).filter(h => /peso-/.test(h)).map(h => /peso-(\w+)/.exec(h)[1]).sort();
  };
  const set = async v => { await worker.evaluate(x => chrome.storage.local.set(x), v); await wait(400); };
  const everything = await load();
  assert.deepEqual([...new Set(everything)], ['fuente', 'imagen', 'script', 'video']);
  await set({ max: true });
  assert.deepEqual([...new Set(await load())], ['script']);
  assert.ok(await worker.evaluate(async () => (await chrome.alarms.get('memoria')).periodInMinutes) === 0.5);
  await set({ media: ['revista.test'] });
  assert.deepEqual(await load(), everything);
  await set({ max: false, media: [] });
  assert.deepEqual(await load(), everything);
});

// --- Interfaz ----------------------------------------------------------------
await test('los ajustes cargan sin errores y guardan los cambios', async () => {
  const p = await context.newPage();
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  await p.goto(`chrome-extension://${id}/options.html`);
  await p.getByText('Avisos de cookies').click();
  assert.ok(await until(() => worker.evaluate(async () => (await chrome.declarativeNetRequest.getEnabledRulesets()).includes('cookies'))));
  await p.locator('#paused').fill('https://www.ejemplo.com/ruta\nno es un sitio');
  await p.locator('#paused').blur();
  assert.match(await p.locator('#pausedErr').textContent(), /no es un sitio/);
  await p.locator('#paused').fill('https://www.ejemplo.com/ruta');
  await p.locator('#paused').blur();
  assert.ok(await until(async () => (await p.locator('#paused').inputValue()) === 'ejemplo.com'));
  assert.match(await p.locator('#about').textContent(), /filtros del/);
  if (process.env.SHOTS) {
    await p.screenshot({ path: `${process.env.SHOTS}/ajustes.png`, fullPage: true });
    for (const scheme of ['light', 'dark']) {
      const pop = await context.newPage();
      await pop.setViewportSize({ width: 340, height: 480 });
      await pop.emulateMedia({ colorScheme: scheme });
      // El panel lee la pestaña activa; aquí es él mismo, así que se simula una página normal.
      await pop.addInitScript(() => { const q = chrome.tabs.query.bind(chrome.tabs); chrome.tabs.query = async o => (o.active ? (await q({})).filter(t => t.url === 'https://noticias.test/') : q(o)); });
      await pop.goto(`chrome-extension://${id}/popup.html`);
      await wait(400);
      await pop.screenshot({ path: `${process.env.SHOTS}/panel-${scheme}.png` });
      if (scheme === 'light') await pop.close();
    }
  }
  assert.deepEqual(errors, []);
});

await context.close();
close();
end();
