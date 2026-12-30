// Convierte filtros de red en reglas declarativeNetRequest y las compacta.
import { ALL_TYPES, HOSTNAME } from './parse.mjs';
import { hostCandidates } from '../src/hosts.js';

const PRIORITY = { removeparam: 2, block: 10, redirect: 11, csp: 12, allow: 20, important: 30, importantRedirect: 31 };
// Los filtros "sitio.*" no tienen equivalente en DNR: se expanden a los sufijos más habituales.
export const TLDS = ('com net org io co me tv to cc info biz xyz app dev site online club top pro live life fun icu lol vip ws sx ru de fr es it pt pl nl be ch at eu uk us ca au in jp mx ar cl pe '
  + 'co.uk com.br com.mx com.ar com.co com.pe com.au com.tr co.jp co.in').split(' ');

export const expandEntity = d => (d.endsWith('.*') ? TLDS.map(t => d.slice(0, -1) + t) : [d]);
const domains = list => [...new Set(list.flatMap(expandEntity))].filter(d => HOSTNAME.test(d) || /^[a-z0-9-]+$/.test(d));

export function toRules(f, { alias, usedWar, blockedHosts, badRegex }) {
  const c = {};
  if (f.regex) {
    if (badRegex.has(f.regex)) return { skip: 'regex-no-soportada' };
    if (/\(\?[=!<]|\\[1-9]/.test(f.regex)) return { skip: 'regex-no-soportada' };
    c.regexFilter = f.regex;
  } else if (f.pattern) {
    if (/[^\x20-\x7e]/.test(f.pattern) || f.pattern.startsWith('||*') || f.pattern === '||') return { skip: 'patron-no-ascii' };
    c.urlFilter = f.matchCase ? f.pattern : f.pattern.toLowerCase();
  }
  if (f.matchCase) c.isUrlFilterCaseSensitive = true;

  const targets = domains(f.targets);
  if (f.targets.length && !targets.length) return { skip: 'dominio-invalido' };
  if (f.host) {
    // Con ||host^ y además to=, el patrón se conserva y to= pasa a requestDomains.
    if (targets.length) { c.urlFilter = `||${f.host}^`; c.requestDomains = targets; } else c.requestDomains = [f.host];
  } else if (targets.length) c.requestDomains = targets;
  if (f.notTargets.length) c.excludedRequestDomains = domains(f.notTargets);
  if (f.initiators.length) {
    c.initiatorDomains = domains(f.initiators);
    if (!c.initiatorDomains.length) return { skip: 'dominio-invalido' };
  }
  if (f.notInitiators.length) c.excludedInitiatorDomains = domains(f.notInitiators);
  if (f.party) c.domainType = f.party;
  if (f.methods.length) c.requestMethods = f.methods;
  if (f.notMethods.length) c.excludedRequestMethods = f.notMethods;

  if (f.types.size) c.resourceTypes = ALL_TYPES.filter(t => f.types.has(t) && !f.notTypes.has(t));
  else if (f.notTypes.size) c.resourceTypes = ALL_TYPES.filter(t => t !== 'main_frame' && !f.notTypes.has(t));
  if (c.resourceTypes && !c.resourceTypes.length) return { skip: 'sin-tipos' };

  const scoped = c.regexFilter || c.urlFilter || c.requestDomains || c.initiatorDomains;
  if (f.removeparam) {
    if (f.allow) return { priority: PRIORITY.allow, action: { type: 'allow' }, condition: { ...c, resourceTypes: c.resourceTypes ?? ['main_frame', 'sub_frame', 'xmlhttprequest'] } };
    if (!/^[\w.%[\]-]+$/.test(f.removeparam)) return { skip: 'removeparam-regex' };
    c.resourceTypes ??= ['main_frame', 'sub_frame', 'xmlhttprequest'];
    // Sin urlFilter, la regla solo se evalúa en URL que contengan el parámetro.
    if (!c.regexFilter && !c.urlFilter) c.urlFilter = `^${f.removeparam.toLowerCase()}=`;
    return { priority: PRIORITY.removeparam, action: { type: 'redirect', redirect: { transform: { queryTransform: { removeParams: [f.removeparam] } } } }, condition: c };
  }
  if (f.csp !== undefined) {
    if (f.allow || !f.csp || !scoped) return { skip: 'opcion-csp' };
    c.resourceTypes = ['main_frame', 'sub_frame'];
    return { priority: PRIORITY.csp, action: { type: 'modifyHeaders', responseHeaders: [{ header: 'content-security-policy', operation: 'append', value: f.csp }] }, condition: c };
  }
  if (!scoped) return { skip: 'demasiado-general' };
  if (f.allow) {
    const page = c.resourceTypes?.includes('main_frame');
    if (page) {
      const frames = c.resourceTypes.filter(t => t.endsWith('_frame'));
      if (frames.length !== c.resourceTypes.length) return { skip: 'excepcion-mixta' };
    }
    return { priority: f.important ? PRIORITY.important + 5 : PRIORITY.allow, action: { type: page ? 'allowAllRequests' : 'allow' }, condition: c };
  }
  if (f.redirect) {
    const file = alias.get(f.redirect);
    if (!file) return f.onlyRedirect ? { skip: 'recurso-desconocido' } : block(f, c);
    if (f.onlyRedirect) {
      // redirect-rule solo actúa sobre lo que otra regla bloquea; se conserva si el destino está bloqueado.
      const host = /^\|\|([^/^*:?|]+)/.exec(f.host ? `||${f.host}` : f.pattern)?.[1];
      if (!host || !hostCandidates(host).some(h => blockedHosts.has(h))) return { skip: 'redirect-rule-general' };
    }
    if (c.resourceTypes) c.resourceTypes = c.resourceTypes.filter(t => t !== 'main_frame');
    if (c.resourceTypes && !c.resourceTypes.length) return { skip: 'sin-tipos' };
    usedWar.add(file);
    return { priority: f.important ? PRIORITY.importantRedirect : PRIORITY.redirect, action: { type: 'redirect', redirect: { extensionPath: `/war/${file}` } }, condition: c };
  }
  return block(f, c);
}

const block = (f, c) => ({ priority: f.important ? PRIORITY.important : PRIORITY.block, action: { type: 'block' }, condition: c });

const sorted = c => Object.fromEntries(Object.entries(c).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, Array.isArray(v) ? [...v].sort() : v]));

function mergeOn(rules, field, extraKey) {
  const groups = new Map(), out = [];
  for (const r of rules) {
    if (!r.condition[field]) { out.push(r); continue; }
    const { [field]: values, ...rest } = r.condition;
    const key = JSON.stringify([r.priority, r.action, sorted(rest), extraKey?.(r)]);
    const g = groups.get(key);
    if (g) values.forEach(v => g.values.add(v)); else groups.set(key, { r, rest, values: new Set(values) });
  }
  for (const { r, rest, values } of groups.values()) {
    out.push({ ...r, condition: { ...rest, [field]: pruneSubdomains([...values]) } });
  }
  return out;
}

/** Quita "a.b.com" si "b.com" ya está: requestDomains e initiatorDomains incluyen subdominios. */
function pruneSubdomains(list) {
  const set = new Set(list);
  return list.filter(d => {
    for (let i = d.indexOf('.'); i > 0; i = d.indexOf('.', i + 1)) if (set.has(d.slice(i + 1))) return false;
    return true;
  }).sort();
}

export function mergeRules(rules) {
  const unique = [...new Map(rules.map(r => [JSON.stringify([r.priority, r.action, sorted(r.condition)]), r])).values()];
  let out = mergeOn(unique, 'requestDomains');
  out = mergeOn(out, 'initiatorDomains');
  return out.map((r, i) => ({ id: i + 1, ...r }));
}
