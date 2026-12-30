import { chromium } from 'playwright-core';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const EXT = fileURLToPath(new URL('../dist/chromium', import.meta.url));

/** Abre un Chromium limpio; todos los dominios apuntan al servidor local de pruebas. */
export async function launch({ port = 9, extension = EXT, wait = true, args = [] } = {}) {
  const context = await chromium.launchPersistentContext(await mkdtemp(join(tmpdir(), 'ligero-')), {
    executablePath: process.env.CHROME ?? '/usr/bin/google-chrome',
    headless: false,
    ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--headless=new', '--no-proxy-server', `--host-resolver-rules=MAP * 127.0.0.1:${port}`, '--ignore-certificate-errors',
      '--disable-features=HttpsUpgrades,HttpsFirstBalancedModeAutoEnable', '--autoplay-policy=no-user-gesture-required',
      '--enable-unsafe-extension-debugging', ...args],
    viewport: { width: 1000, height: 700 },
  });
  if (!extension) return { context };
  const [worker, { id }] = await Promise.all([
    context.waitForEvent('serviceworker', { timeout: 10_000 }),
    context.browser().newBrowserCDPSession().then(cdp => cdp.send('Extensions.loadUnpacked', { path: extension })),
  ]);
  if (!wait) return { context, worker, id };
  // La instalación termina cuando los scriptlets y la alarma quedan registrados.
  for (let i = 0; i < 100; i++) {
    const ready = await worker.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).length > 0 && !!(await chrome.alarms.get('memoria'))).catch(() => false);
    if (ready) return { context, worker, id };
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('La extensión no terminó de instalarse');
}
