// Genera las imágenes de la ficha de la tienda a partir de la extensión real. Uso: node tests/capturas.mjs <carpeta>
import { readFileSync } from 'node:fs';
import { launch } from './launch.mjs';
import { serve, wait } from './site.mjs';
const out = process.argv[2];
const { port } = await serve({});
const { context, id } = await launch({ port });
const names = ['ejemplo.com', ...Array.from({ length: 23 }, (_, i) => `sitio${i + 1}.test`)];
const first = await context.newPage();
await first.goto('https://ejemplo.com/');
const ui = await context.newPage();
await ui.goto(`chrome-extension://${id}/options.html`);
await ui.evaluate(async names => { for (const n of names) await chrome.tabs.create({ url: `https://${n}/`, active: false }); }, names.slice(1));
await wait(5000);
await ui.evaluate(async () => (await import('./memory.js')).sweep({ force: true }));
const shot = async (page, opts) => (await page.screenshot(opts)).toString('base64');
const popup = async scheme => {
  const p = await context.newPage();
  await p.emulateMedia({ colorScheme: scheme });
  await p.setViewportSize({ width: 340, height: 640 });
  // El panel se abre aquí en una pestaña: se le indica cuál es la página "a la vista".
  await p.addInitScript(() => {
    const q = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = async o => (o.active ? (await q({})).filter(t => t.url === 'https://ejemplo.com/') : (await q({})).filter(t => t.url.startsWith('https:')));
  });
  await p.goto(`chrome-extension://${id}/popup.html`);
  await wait(600);
  const cdp = await context.newCDPSession(p);
  const height = await p.evaluate(() => Math.ceil(document.body.getBoundingClientRect().height));
  const r = await cdp.send('Page.captureScreenshot', { clip: { x: 0, y: 0, width: 340, height, scale: 3 }, captureBeyondViewport: true });
  await p.close();
  return { src: `data:image/png;base64,${r.data}`, height };
};
const light = await popup('light'), dark = await popup('dark');
const icon = `data:image/png;base64,${readFileSync(new URL('../src/img/128.png', import.meta.url)).toString('base64')}`;
const page = await context.newPage();
const render = async (file, width, height, html) => {
  await page.setViewportSize({ width, height });
  await page.setContent(`<style>*{box-sizing:border-box;margin:0}body{width:${width}px;height:${height}px;overflow:hidden;font-family:system-ui,"DejaVu Sans",sans-serif;color:#14231f;background:#e3ece8}
    .l{display:grid;grid-template-columns:1fr 470px;height:100%;align-items:center;padding:0 70px 0 84px;gap:50px}
    h1{font-size:54px;line-height:1.1;letter-spacing:-.02em;text-wrap:balance}p{font-size:23px;line-height:1.45;margin-top:22px;color:#41544d}
    .p{border-radius:16px;box-shadow:0 24px 60px #14231f40;display:block;justify-self:center}
    .d{background:#111a17;color:#e8efec}.d p{color:#9db0a9}</style>${html}`);
  await wait(200);
  await page.screenshot({ path: `${out}/${file}` });
};
const h = p => `height:${Math.min(720, p.height * 1.25)}px`;
await render('captura-1.png', 1280, 800, `<div class="l"><div><h1>Menos anuncios. Menos memoria.</h1><p>Bloquea anuncios, rastreadores y ventanas emergentes, y duerme las pestañas que no estás usando.</p></div><img class="p" style="${h(light)}" src="${light.src}"></div>`);
await render('captura-2.png', 1280, 800, `<div class="l d" style="height:800px"><div><h1>Todo desde un panel</h1><p>Pausa el bloqueo en un sitio, oculta lo que te estorba y elige cuándo duermen las pestañas.</p></div><img class="p" style="${h(dark)}" src="${dark.src}"></div>`);
await ui.emulateMedia({ colorScheme: 'light' });
await ui.setViewportSize({ width: 1280, height: 800 });
await ui.reload(); await wait(400);
await ui.screenshot({ path: `${out}/captura-3.png` });
await ui.evaluate(() => document.querySelector('#mem').previousElementSibling.scrollIntoView());
await ui.evaluate(() => scrollBy(0, -20)); await wait(300);
await ui.screenshot({ path: `${out}/captura-4.png` });
await render('mosaico-440x280.png', 440, 280, `<div style="height:280px;background:#1f5c4d;color:#fff;display:flex;align-items:center;justify-content:center;gap:22px"><div style="background:#e3ece8;border-radius:28px;padding:16px"><img src="${icon}" width="96" height="96" style="display:block"></div><b style="font-size:44px;letter-spacing:-.02em">Ligerotab</b></div>`);
const tab = on => `<i style="width:92px;height:66px;border-radius:14px 14px 0 0;${on ? 'background:#f0a35c' : 'border:4px solid #5b8f81;border-bottom-width:4px'}"></i>`;
await render('marquesina-1400x560.png', 1400, 560, `<div style="height:560px;background:#1f5c4d;color:#fff;display:grid;grid-template-columns:1fr 520px;align-items:center;gap:60px;padding:0 100px">
  <div><div style="display:flex;align-items:center;gap:32px"><div style="background:#e3ece8;border-radius:36px;padding:20px"><img src="${icon}" width="116" height="116" style="display:block"></div><b style="font-size:96px;letter-spacing:-.03em">Ligerotab</b></div>
  <div style="font-size:38px;line-height:1.3;margin-top:36px;color:#d3e4de">Menos anuncios. Menos memoria.</div></div>
  <div style="display:grid;grid-template-columns:repeat(4,92px);gap:34px 40px;justify-content:end">${Array.from({ length: 12 }, (_, i) => tab(i === 5)).join('')}</div></div>`);
process.exit(0);
