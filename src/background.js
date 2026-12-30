import { DEFAULTS, load, save, hostOf } from './settings.js';
import { matchesAny } from './hosts.js';
import { alwaysCss, applyNetwork, applyScriptlets, cosmeticsFor, hideCss, injectScriptlets, isPopupAd, learn, tokensCss } from './blocking.js';
import * as burst from './burst.js';
import { canSleep, idleMinutes, noteActivated, sweep } from './memory.js';

let settings; // promesa en caché mientras el proceso siga despierto
const current = () => (settings ??= load());

let queue = Promise.resolve();
const enqueue = fn => (queue = queue.then(fn).catch(e => console.error('Ligerotab:', e)));

const schedule = async () => {
  const s = await current();
  await chrome.alarms.clear('memoria');
  if (canSleep && s.memory.on) await chrome.alarms.create('memoria', { periodInMinutes: Math.max(0.5, Math.min(5, idleMinutes(s) / 4)) });
};

async function applyAll() {
  const s = await current();
  await applyNetwork(s);
  await applyScriptlets(s);
  await schedule();
  await chrome.declarativeNetRequest.setExtensionActionOptions?.({ displayActionCountAsBadgeText: true });
  await chrome.action.setBadgeBackgroundColor({ color: '#1f5c4d' });
}

chrome.runtime.onInstalled.addListener(() => { enqueue(applyAll); });
chrome.runtime.onStartup.addListener(() => { enqueue(schedule); });

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !Object.keys(DEFAULTS).some(k => k in changes)) return;
  settings = undefined;
  if (changes.groups || changes.paused) {
    enqueue(async () => { const s = await current(); await applyNetwork(s); await applyScriptlets(s); });
  }
  if (changes.max || changes.media) enqueue(async () => applyNetwork(await current()));
  if (changes.memory || changes.max) { enqueue(schedule); enqueue(() => sweep()); }
});

chrome.alarms.onAlarm.addListener(a => { if (a.name === 'memoria') enqueue(async () => { await burst.cleanup(); await sweep(); }); });

// --- Muchas pestañas a la vez ---------------------------------------------
let settle;
chrome.tabs.onCreated.addListener(tab => { burst.onCreated(tab, current); });
chrome.tabs.onRemoved.addListener(id => { burst.release([id]); });
chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  burst.onActivated(tabId);
  burst.ensureAwake(tabId);
  enqueue(() => noteActivated(tabId, windowId));
  // Unos segundos de margen: al pasar de largo por varias pestañas, o volver enseguida a la anterior, nada se recarga.
  clearTimeout(settle);
  settle = setTimeout(() => enqueue(() => sweep()), 5000);
});

// --- Scriptlets -----------------------------------------------------------
chrome.webNavigation.onCommitted.addListener(async ({ url, tabId, frameId, documentId }) => {
  if (!frameId) burst.onCommitted(tabId, current);
  const host = hostOf(url);
  const s = await current();
  if (!host || matchesAny(host, s.paused)) return;
  if (frameId && s.paused.length) {
    const top = await chrome.tabs.get(tabId).catch(() => null);
    if (matchesAny(hostOf(top?.url ?? ''), s.paused)) return;
  }
  const target = { tabId, ...(documentId ? { documentIds: [documentId] } : { frameIds: [frameId] }) };
  const bundles = await injectScriptlets(host, target, s);
  if (!bundles) return;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || tab.incognito) return; // lo visitado en privado no se recuerda
  enqueue(async () => learn(host, bundles, await current()));
}, { url: [{ schemes: ['http', 'https'] }] });

// --- Páginas --------------------------------------------------------------
const insert = (sender, css) => css && chrome.scripting.insertCSS({
  target: { tabId: sender.tab.id, ...(sender.documentId ? { documentIds: [sender.documentId] } : { frameIds: [sender.frameId] }) },
  css, origin: 'USER',
}).catch(() => {}); // la página pudo cerrarse entretanto

const handlers = {
  async init(_, sender) {
    const s = await current();
    const host = hostOf(sender.url);
    if (!host || matchesAny(hostOf(sender.tab.url) || host, s.paused)) return { off: true };
    const c = await cosmeticsFor(host, s);
    await insert(sender, [hideCss(c.hide), ...c.style].filter(Boolean).join('\n'));
    if (c.generic) await insert(sender, await alwaysCss(s, c.except));
    return { generic: c.generic, procedural: [...c.procedural] };
  },
  async tokens({ list }, sender) {
    const s = await current();
    const c = await cosmeticsFor(hostOf(sender.url), s);
    if (c.generic) await insert(sender, await tokensCss(list, s, c.except));
  },
  async hide({ selector }, sender) {
    const s = await current();
    const site = hostOf(sender.url).replace(/^www\./, '');
    if (!site) return;
    const list = new Set(s.hidden[site]).add(String(selector));
    await save({ hidden: { ...s.hidden, [site]: [...list] } });
    await insert(sender, hideCss([selector]));
  },
};

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !sender.tab || !Object.hasOwn(handlers, msg?.type)) return;
  handlers[msg.type](msg, sender).then(reply, e => { console.error('Ligerotab:', e); reply(null); });
  return true;
});

// --- Ventanas emergentes --------------------------------------------------
chrome.webNavigation.onCreatedNavigationTarget.addListener(async ({ sourceTabId, tabId, url }) => {
  const s = await current();
  if (!s.popups) return;
  const opener = await chrome.tabs.get(sourceTabId).catch(() => null);
  const from = hostOf(opener?.url ?? '');
  if (!from || matchesAny(from, s.paused)) return;
  if (await isPopupAd(url, from)) await chrome.tabs.remove(tabId).catch(() => {});
});
