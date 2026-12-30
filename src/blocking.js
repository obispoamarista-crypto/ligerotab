// Bloqueo: aplica los ajustes a las reglas de red, los scriptlets y los filtros cosméticos.
import { COSMETIC_SHARDS, SCRIPTLET_SHARDS, baseLabel, hostCandidates, matchesAny, shardOf } from './hosts.js';

// allowAllRequests cubre los marcos anidados, pero Chrome puede tardar en aplicarlo a las primeras peticiones de la
// página; la regla por dominio de origen cubre esas.
const cache = new Map();

/** Lee un JSON del paquete y conserva los últimos usados mientras el proceso siga despierto. */
async function read(path) {
  if (!cache.has(path)) {
    if (cache.size > 40) cache.delete(cache.keys().next().value);
    const p = fetch(chrome.runtime.getURL(path)).then(r => r.json());
    p.catch(() => cache.delete(path));
    cache.set(path, p);
  }
  return cache.get(path);
}
const once = async path => (await fetch(chrome.runtime.getURL(path))).json();

const active = settings => Object.keys(settings.groups).filter(g => settings.groups[g]);

// Sin estas imágenes no se puede superar un captcha.
const CAPTCHA = ['recaptcha.net', 'www.gstatic.com', 'www.google.com', 'hcaptcha.com', 'challenges.cloudflare.com', 'arkoselabs.com', 'geetest.com'];

function saverRules(keep) {
  const excludedInitiatorDomains = keep.length ? { excludedInitiatorDomains: keep } : {};
  return [
    { id: 3, priority: 40, action: { type: 'block' }, condition: { resourceTypes: ['image', 'media', 'font'], excludedRequestDomains: CAPTCHA, ...excludedInitiatorDomains } },
    // Los sitios que lo entienden responden con una versión más ligera.
    { id: 4, priority: 40, action: { type: 'modifyHeaders', requestHeaders: [{ header: 'save-data', operation: 'set', value: 'on' }] },
      condition: { resourceTypes: ['main_frame', 'sub_frame', 'script', 'stylesheet', 'xmlhttprequest'] } },
  ];
}

export async function applyNetwork(settings) {
  const on = active(settings);
  const off = Object.keys(settings.groups).filter(g => !on.includes(g));
  await chrome.declarativeNetRequest.updateEnabledRulesets({ enableRulesetIds: on, disableRulesetIds: off });
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: (await chrome.declarativeNetRequest.getDynamicRules()).map(r => r.id),
    addRules: [
      ...(settings.paused.length ? [
        { id: 1, priority: 1000, action: { type: 'allowAllRequests' }, condition: { requestDomains: settings.paused, resourceTypes: ['main_frame'] } },
        { id: 2, priority: 1000, action: { type: 'allow' }, condition: { initiatorDomains: settings.paused } },
      ] : []),
      ...(settings.max ? saverRules(settings.media) : []),
    ],
  });
}

// --- Scriptlets -----------------------------------------------------------
// Registrar de antemano los más de 20.000 sitios con scriptlets costaría cientos de MB. En su lugar, la primera
// visita a un sitio los inyecta en cuanto empieza a cargar, y a partir de ahí queda registrado para que el
// navegador los ejecute antes que la página. La lista de sitios aprendidos no sale del equipo.
const MAX_LEARNED = 400;
const POPULAR = ['www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'www.twitch.tv', 'www.facebook.com', 'www.instagram.com',
  'x.com', 'www.reddit.com', 'www.yahoo.com', 'es.yahoo.com', 'www.google.com', 'www.bing.com', 'www.msn.com', 'elpais.com',
  'www.elmundo.es', 'www.marca.com', 'as.com', 'www.infobae.com', 'www.eluniversal.com.mx', 'www.milenio.com', 'www.clarin.com'];
let learned; // promesa de { host: [paquetes] }

const learnedHosts = () => (learned ??= chrome.storage.local.get('learned').then(r => r.learned ?? {}));

/** Paquetes de scriptlets que corresponden a un host, de todos los grupos. */
async function bundlesFor(host) {
  const hosts = await read(`scriptlets/hosts-${shardOf(host, SCRIPTLET_SHARDS)}.json`);
  return [...new Set(hostCandidates(host).flatMap(n => (Object.hasOwn(hosts, n) ? hosts[n] : [])))];
}
const groupOf = bundle => bundle.split('-')[0];
const worldOf = bundle => (bundle.split('-')[1][0] === 'm' ? 'MAIN' : 'ISOLATED');

async function register(settings, only) {
  const all = await learnedHosts();
  const on = active(settings);
  const matches = new Map();
  for (const [host, bundles] of Object.entries(all)) for (const b of bundles) {
    if (only && !only.includes(b)) continue;
    if (on.includes(groupOf(b))) matches.set(b, [...(matches.get(b) ?? []), `*://${host}/*`]);
  }
  const excludeMatches = settings.paused.map(d => `*://*.${d}/*`);
  const scripts = [...matches].map(([b, m]) => ({
    id: b, js: [`scriptlets/${b}.js`], matches: m, world: worldOf(b),
    runAt: 'document_start', allFrames: true, persistAcrossSessions: true,
    ...(excludeMatches.length ? { excludeMatches } : {}),
  }));
  const existing = (await chrome.scripting.getRegisteredContentScripts()).map(s => s.id).filter(id => !only || only.includes(id));
  if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: existing });
  if (scripts.length) await chrome.scripting.registerContentScripts(scripts);
}

/** Vuelve a registrar todo; hace falta al cambiar los ajustes o al actualizar los filtros. */
export async function applyScriptlets(settings) {
  const old = Object.keys(await learnedHosts());
  const next = {};
  for (const host of new Set([...POPULAR, ...old])) {
    const bundles = await bundlesFor(host);
    if (bundles.length) next[host] = bundles;
  }
  learned = Promise.resolve(next);
  await chrome.storage.local.set({ learned: next });
  await register(settings);
}

/** Primera visita: inyecta ya. Devuelve los paquetes por registrar, o null si no hay nada nuevo. */
export async function injectScriptlets(host, target, settings) {
  const known = await learnedHosts();
  if (Object.hasOwn(known, host)) return null;
  const bundles = await bundlesFor(host);
  if (!bundles.length) return null;
  const on = active(settings);
  await Promise.all(bundles.filter(b => on.includes(groupOf(b))).map(b => chrome.scripting.executeScript({
    target, world: worldOf(b), files: [`scriptlets/${b}.js`], injectImmediately: true,
  }).catch(() => {}))); // el marco pudo desaparecer
  return bundles;
}

export async function learn(host, bundles, settings) {
  const all = await learnedHosts();
  if (Object.hasOwn(all, host)) return;
  all[host] = bundles;
  const hosts = Object.keys(all);
  const changed = [...bundles];
  while (hosts.length > MAX_LEARNED) { const h = hosts.shift(); changed.push(...all[h]); delete all[h]; }
  await chrome.storage.local.set({ learned: all });
  await register(settings, changed);
}

/** Filtros cosméticos propios de un host: { hide, style, procedural, except, generic }. */
export async function cosmeticsFor(host, settings) {
  const off = await read('cosmetic/off.json');
  const all = { hide: new Set(), style: new Set(), procedural: new Set(), except: new Set(), generic: true };
  if (matchesAny(host, off.all)) return { ...all, generic: false };
  if (matchesAny(host, off.generic)) all.generic = false;
  const names = hostCandidates(host);
  if (!matchesAny(host, off.specific)) {
    const shard = shardOf(host, COSMETIC_SHARDS);
    for (const g of active(settings)) {
      const { S, H } = await read(`cosmetic/${g}/${shard}.json`);
      for (const n of names) {
        const e = Object.hasOwn(H, n) ? H[n] : null;
        if (!e) continue;
        e.h?.forEach(i => all.hide.add(S[i]));
        e.s?.forEach(i => all.style.add(S[i]));
        e.p?.forEach(i => all.procedural.add(S[i]));
        e.x?.forEach(i => all.except.add(S[i]));
      }
    }
    for (const x of all.except) { all.hide.delete(x); all.style.delete(x); all.procedural.delete(x); }
  }
  for (const n of names) settings.hidden[n]?.forEach(s => all.hide.add(s));
  return all;
}

// Una regla por selector: si el navegador no entiende uno, solo se pierde ese.
export const hideCss = selectors => [...selectors].map(s => `${s}{display:none!important}`).join('\n');

export async function alwaysCss(settings, except) {
  const out = [];
  for (const g of active(settings)) out.push(...(await read(`cosmetic/${g}/generic.json`)).always);
  return hideCss(out.filter(s => !except.has(s)));
}

export async function tokensCss(tokens, settings, except) {
  const out = new Set();
  for (const g of active(settings)) {
    const { keyed } = await read(`cosmetic/${g}/generic.json`);
    for (const t of tokens) {
      if (!Object.hasOwn(keyed, t)) continue;
      for (const s of keyed[t] === 0 ? [t] : keyed[t]) if (!except.has(s)) out.add(s);
    }
  }
  return hideCss(out);
}

let popupHosts;
export async function isPopupAd(url, openerHost) {
  let host;
  try { host = new URL(url).hostname; } catch { return false; }
  if (!host || baseLabel(host) === baseLabel(openerHost)) return false;
  popupHosts ??= once('popups.json').then(l => new Set(l));
  const set = await popupHosts;
  return hostCandidates(host).some(h => set.has(h));
}
