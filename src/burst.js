// Ráfagas: las pestañas que se abren en segundo plano por encima del límite quedan en espera.
// Solo se descarga su HTML, lo justo para tener dirección y título; el resto se carga al entrar en ellas.
import { hostOf } from './settings.js';
import { matchesAny } from './hosts.js';
import { awakeLimit, canSleep, isAwake, protection } from './memory.js';

const RULE = 1;
const TITLE_WAIT = 2500;
const EVERYTHING_ELSE = ['sub_frame', 'stylesheet', 'script', 'image', 'font', 'object', 'xmlhttprequest', 'ping', 'media', 'websocket', 'other'];

let held; // promesa de Map(id de pestaña → momento), con copia en storage.session por si el proceso se reinicia
const heldTabs = () => (held ??= chrome.storage.session.get('held').then(r => new Map(r.held ?? [])));

let queue = Promise.resolve();
const serial = fn => (queue = queue.then(fn).catch(e => console.error('Ligerotab:', e)));

async function commit(map) {
  await chrome.storage.session.set({ held: [...map] });
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [RULE],
    addRules: map.size ? [{ id: RULE, priority: 900, action: { type: 'block' }, condition: { tabIds: [...map.keys()], resourceTypes: EVERYTHING_ELSE } }] : [],
  });
}

export const release = ids => serial(async () => {
  const map = await heldTabs();
  if (ids.filter(id => map.delete(id)).length) await commit(map);
});

/**
 * Muchos sitios ponen el título con código que en espera no se ejecuta ("- YouTube", o nada).
 * Se toma el que la página declara para compartirla o, si es una búsqueda, lo buscado.
 */
function betterTitle() {
  const site = location.hostname.replace(/^www\./, '');
  const weak = t => !t || /^[-–|·\s]/.test(t) || t.toLowerCase() === site.split('.')[0];
  const parsed = document.readyState !== 'loading';
  if (!weak(document.title.trim())) return true;
  const declared = document.querySelector('meta[property="og:title"],meta[name="title"],meta[name="twitter:title"]')?.content?.trim();
  if (!weak(declared)) { document.title = `${declared} - ${site}`; return true; }
  if (!parsed) return false;
  const q = new URLSearchParams(location.search);
  const search = (q.get('search_query') || q.get('query') || q.get('q') || '').trim();
  if (search) document.title = `${search} - ${site}`;
  return true;
}
const nameTab = tabId => Promise.race([
  chrome.scripting.executeScript({ target: { tabId }, func: betterTitle, injectImmediately: true }).then(r => r[0]?.result, () => true),
  new Promise(r => setTimeout(r, 500, false)),
]);

let arrivals = [];

/** Pestañas nuevas en segundo plano: decide cuáles cargan y cuáles esperan. Una ráfaga se resuelve en un solo paso. */
export function onCreated(tab, getSettings) {
  if (!canSleep || tab.active || tab.pinned || tab.discarded) return;
  arrivals.push(tab);
  if (arrivals.length === 1) serial(() => admit(getSettings));
}

async function admit(getSettings) {
  const s = await getSettings();
  const limit = awakeLimit(s);
  const map = await heldTabs();
  const open = await chrome.tabs.query({});
  const batch = arrivals;
  arrivals = [];
  if (!s.memory.on || limit === Infinity) return;
  const isNew = new Set(batch.map(t => t.id));
  let awake = open.filter(t => !isNew.has(t.id) && !map.has(t.id) && isAwake(t)).length;
  let changed = false;
  for (const tab of batch) {
    const url = tab.pendingUrl || tab.url;
    const blank = !url || url === 'about:blank';
    if (!blank && (!hostOf(url) || matchesAny(hostOf(url), s.paused))) continue;
    if (awake < limit) { awake++; continue; }
    map.set(tab.id, Date.now());
    changed = true;
  }
  if (changed) await commit(map);
}

/** El HTML de una pestaña ya llegó: si estaba en espera, se duerme en cuanto tiene título. */
export async function onCommitted(tabId, getSettings) {
  await queue; // la decisión de onCreated puede estar aún en cola
  if (!(await heldTabs()).has(tabId)) return;
  const { memory } = await getSettings();
  let tab;
  for (const end = Date.now() + TITLE_WAIT; Date.now() < end; await new Promise(r => setTimeout(r, 100))) {
    tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab || tab.active) break;
    if (await nameTab(tabId)) break;
  }
  if (tab?.active) return; // onActivated la libera y la recarga
  const reason = tab && protection({ ...tab, status: 'complete' }, memory);
  if (tab && !reason && await chrome.tabs.discard(tabId).catch(() => null)) {
    await release([tabId]);
    // Si la persona entró justo entonces, la página pudo empezar a cargar con los recursos aún retenidos.
    const now = await chrome.tabs.get(tabId).catch(() => null);
    if (now?.active) await chrome.tabs.reload(tabId).catch(() => {});
    return;
  }
  await release([tabId]);
  if (tab) await chrome.tabs.reload(tabId).catch(() => {}); // protegida: se carga entera
}

/** La persona entra en una pestaña que aún estaba en espera: se recarga completa. */
export async function onActivated(tabId) {
  await queue;
  if (!(await heldTabs()).has(tabId)) return;
  await release([tabId]);
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (hostOf(tab?.url ?? '')) await chrome.tabs.reload(tabId).catch(() => {}); // si aún no llegó el HTML, seguirá cargando sola
}

/**
 * Chrome no carga una pestaña dormida al entrar en ella si su ventana no tiene el foco o está minimizada.
 * Se le pide expresamente. En una ventana con foco ya estará cargando y no se toca.
 */
export async function ensureAwake(tabId) {
  for (const ms of [200, 700, 2000]) {
    await new Promise(r => setTimeout(r, ms));
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab?.active || !hostOf(tab.url) || (!tab.discarded && tab.status !== 'unloaded')) return;
    await chrome.tabs.reload(tabId).catch(() => {});
  }
}

/** Suelta las que nunca llegaron a cargar, por ejemplo por un error de red. */
export async function cleanup() {
  await release([...await heldTabs()].filter(([, t]) => Date.now() - t > 60_000).map(([id]) => id));
}
