// Genera los filtros cosméticos: genéricos indexados por clase/id y específicos repartidos por dominio.
import { mkdir, writeFile } from 'node:fs/promises';
import { COSMETIC_SHARDS, shardOf } from '../src/hosts.js';

const IDENT = /[.#]-?[_a-zA-Z][\w-]*/;

/** Clase o id que debe existir en la página para que el selector pueda coincidir. */
export function anchorOf(selector) {
  if (selector.includes(',') || selector.includes('\\')) return null;
  const bare = selector.replace(/\[[^\]]*\]/g, '').replace(/:[a-z-]+\((?:[^()]|\([^()]*\))*\)/g, '');
  return IDENT.exec(bare)?.[0] ?? null;
}

export async function buildCosmetics(groups, off, dir) {
  const stats = {};
  await mkdir(dir, { recursive: true });
  const globalExceptions = new Set();
  for (const g of Object.values(groups)) for (const f of g.cosmetic) {
    if (f.exception && !f.include.length && !f.exclude.length) globalExceptions.add(f.selector);
  }
  for (const [id, g] of Object.entries(groups)) {
    const keyed = {}, always = new Set();
    const hosts = new Map(); // host → { h, s, p, x }
    const add = (host, kind, sel) => {
      if (!hosts.has(host)) hosts.set(host, { h: new Set(), s: new Set(), p: new Set(), x: new Set() });
      hosts.get(host)[kind].add(sel);
    };
    let generic = 0, specific = 0;
    for (const f of g.cosmetic) {
      if (globalExceptions.has(f.selector)) continue;
      const k = { hide: 'h', style: 's', procedural: 'p' }[f.kind];
      if (f.exception) { f.include.forEach(h => add(h, 'x', f.selector)); continue; }
      f.exclude.forEach(h => add(h, 'x', f.selector));
      if (f.include.length) { f.include.forEach(h => add(h, k, f.selector)); specific++; continue; }
      if (k !== 'h') continue; // los genéricos con procedimiento costarían memoria en todas las páginas
      generic++;
      const a = anchorOf(f.selector);
      if (a) (keyed[a] ??= new Set()).add(f.selector); else always.add(f.selector);
    }
    const shards = Array.from({ length: COSMETIC_SHARDS }, () => ({ S: [], H: {}, ids: new Map() }));
    for (const [host, kinds] of hosts) {
      const s = shards[shardOf(host, COSMETIC_SHARDS)];
      const ref = sel => {
        if (!s.ids.has(sel)) { s.ids.set(sel, s.S.length); s.S.push(sel); }
        return s.ids.get(sel);
      };
      s.H[host] = Object.fromEntries(Object.entries(kinds).filter(([, v]) => v.size).map(([k, v]) => [k, [...v].map(ref)]));
    }
    await mkdir(new URL(`${id}/`, dir), { recursive: true });
    for (const [i, { S, H }] of shards.entries()) await writeFile(new URL(`${id}/${i}.json`, dir), JSON.stringify({ S, H }));
    // Un valor idéntico a su clave se abrevia como 0 para reducir el índice.
    const compact = Object.fromEntries(Object.entries(keyed).map(([k, v]) => [k, v.size === 1 && v.has(k) ? 0 : [...v]]));
    await writeFile(new URL(`${id}/generic.json`, dir), JSON.stringify({ keyed: compact, always: [...always] }));
    stats[id] = { ocultarGenericos: generic, siempreActivos: always.size, ocultarPorSitio: specific };
  }
  await writeFile(new URL('off.json', dir), JSON.stringify(Object.fromEntries(Object.entries(off).map(([k, v]) => [k, [...v]]))));
  return stats;
}
