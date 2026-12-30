// Empaqueta los scriptlets de uBlock Origin junto con sus argumentos, en archivos que solo se cargan en los sitios afectados.
import { mkdir, writeFile } from 'node:fs/promises';
import { SCRIPTLET_SHARDS, shardOf } from '../src/hosts.js';

export async function buildScriptlets(groups, at, dir, skip) {
  const { builtinScriptlets } = await import(at('vendor/ublock/resources/scriptlets.js'));
  const byName = new Map(), byFnName = new Map();
  for (const d of builtinScriptlets) {
    byFnName.set(d.name, d);
    for (const n of [d.name, ...(d.aliases ?? [])]) { byName.set(n, d); byName.set(n.replace(/\.js$/, ''), d); }
  }
  await mkdir(dir, { recursive: true });
  const index = Array.from({ length: SCRIPTLET_SHARDS }, () => ({})), stats = {};
  // Una excepción de cualquier lista anula el scriptlet en ese sitio.
  const exceptions = new Map();
  for (const g of Object.values(groups)) for (const f of g.scriptlet) if (f.exception) {
    const d = byName.get(f.args[0]);
    const key = f.args[0] ? `${d?.name}|${JSON.stringify(f.args.slice(1))}` : '*';
    for (const h of f.include.length ? f.include : ['*']) (exceptions.get(h) ?? exceptions.set(h, new Set()).get(h)).add(key);
  }
  for (const [id, g] of Object.entries(groups)) {
    const buckets = new Map();
    let count = 0;
    for (const f of g.scriptlet) {
      if (f.exception) continue;
      const d = byName.get(f.args[0]);
      if (!d || d.name.endsWith('.fn')) { skip('scriptlet-desconocido'); continue; }
      if (d.requiresTrust && !f.trusted) { skip('scriptlet-sin-confianza'); continue; }
      if (!f.include.length) { skip('scriptlet-general'); continue; }
      const args = f.args.slice(1);
      const key = `${d.name}|${JSON.stringify(args)}`;
      if (exceptions.get('*')?.has(key)) continue;
      count++;
      const world = d.world ?? 'MAIN';
      for (const host of f.include) {
        const n = shardOf(host, SCRIPTLET_SHARDS);
        const bid = `${id}-${world === 'MAIN' ? 'm' : 'i'}${n}`;
        if (!buckets.has(bid)) buckets.set(bid, { world, fns: new Map(), calls: new Map(), hosts: {} });
        const b = buckets.get(bid);
        b.fns.set(d.name, d);
        if (!b.calls.has(key)) b.calls.set(key, { i: b.calls.size, d, args });
        (b.hosts[host] ??= []).push(b.calls.get(key).i);
        for (const x of f.exclude) (b.hosts[x] ??= []).push(~b.calls.get(key).i);
      }
    }
    for (const [bid, b] of buckets) {
      for (const [host, keys] of exceptions) {
        if (host === '*') continue;
        for (const k of keys) {
          if (k === '*') { if (shardOf(host, SCRIPTLET_SHARDS) === +bid.match(/\d+$/)[0]) (b.hosts[host] ??= []).push('*'); }
          else if (b.calls.has(k)) (b.hosts[host] ??= []).push(~b.calls.get(k).i);
        }
      }
      const fns = new Map();
      const need = name => {
        const d = byFnName.get(name) ?? byName.get(name);
        if (!d || fns.has(d.name)) return;
        fns.set(d.name, d.fn.toString());
        for (const dep of d.dependencies ?? []) need(typeof dep === 'function' ? dep.details.name : dep);
      };
      for (const name of b.fns.keys()) need(name);
      const calls = [...b.calls.values()].map(({ d, args }) => `[${d.fn.name},${JSON.stringify(args)}]`);
      await writeFile(new URL(`${bid}.js`, dir), RUNTIME(`${[...fns.values()].join('\n')}`, calls.join(',\n'), JSON.stringify(b.hosts)));
      const shard = index[+bid.match(/\d+$/)[0]];
      for (const [host, v] of Object.entries(b.hosts)) if (v.some(x => x >= 0)) (shard[host] ??= []).push(bid);
    }
    stats[id] = { scriptlets: count };
  }
  return { index, stats };
}

const RUNTIME = (functions, calls, hosts) => `// Generado por scripts/build.mjs. Funciones de uBlock Origin, (C) Raymond Hill, GPL-3.0.
(() => {
const scriptletGlobals = {};
const hosts = ${hosts};
const suffix = /\\.(?:(?:com?|net|org|go[bv]|edu|ac|ne|or)\\.[a-z]{2}|[a-z0-9-]+)$/;
const names = [];
for (let h = location.hostname; h; h = h.includes('.') ? h.slice(h.indexOf('.') + 1) : '') {
  names.push(h);
  const stem = h.replace(suffix, '');
  if (stem !== h) names.push(stem + '.*');
}
const run = new Set(), not = new Set();
for (const n of names) for (const i of Object.hasOwn(hosts, n) ? hosts[n] : []) {
  if (i === '*') return;
  if (i < 0) not.add(~i); else run.add(i);
}
if (!run.size) return;
${functions}
const calls = [
${calls}
];
for (const i of run) {
  if (not.has(i)) continue;
  try { calls[i][0](...calls[i][1]); } catch {}
}
})();
`;
