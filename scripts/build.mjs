// Compila las listas de lists/ y genera las extensiones en dist/chromium y dist/firefox.
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { activeLines, opensPaywall, parseLine, ALL_TYPES } from './parse.mjs';
import { toRules, mergeRules } from './dnr.mjs';
import { buildCosmetics } from './cosmetics.mjs';
import { buildScriptlets } from './scriptlets.mjs';

const root = new URL('../', import.meta.url);
const at = p => new URL(p, root);

export const GROUPS = {
  anuncios: { files: ['easylist', 'ubo-filters', 'ubo-badware', 'ubo-quickfixes', 'ubo-unbreak', 'ligero'], enabled: true },
  privacidad: { files: ['easyprivacy', 'ubo-privacy'], enabled: true },
  espanol: { files: ['spanish'], enabled: true },
  cookies: { files: ['easylist-cookies', 'ubo-cookies'], enabled: false },
};
const TRUSTED = name => name.startsWith('ubo-') || name === 'ligero';

const skipped = {};
const skip = why => { skipped[why] = (skipped[why] ?? 0) + 1; };

const groups = {};
const bad = new Set();
for (const [id, { files }] of Object.entries(GROUPS)) {
  const g = groups[id] = { network: [], cosmetic: [], scriptlet: [] };
  for (const file of files) {
    const text = await readFile(at(file === 'ligero' ? 'filtros/ligero.txt' : `lists/${file}.txt`), 'utf8');
    for (const line of activeLines(text)) {
      if (id !== 'privacidad' && opensPaywall(line)) { skip('muro-de-pago'); if (process.env.VER_OMITIDOS) console.error(line); continue; }
      const f = parseLine(line, { bareHosts: TRUSTED(file) });
      if (f.skip) { skip(f.skip); continue; }
      f.trusted = TRUSTED(file);
      if (f.bad) bad.add(f.key); else g[f.type].push(f);
    }
  }
}
for (const g of Object.values(groups)) g.network = g.network.filter(f => !bad.has(f.key));

const out = at('dist/comun/');
await rm(at('dist/'), { recursive: true, force: true });
await mkdir(new URL('rules/', out), { recursive: true });

// --- Reglas de red -------------------------------------------------------
const badRegex = new Set(existsSync(at('scripts/regex-no-soportadas.json'))
  ? JSON.parse(await readFile(at('scripts/regex-no-soportadas.json'), 'utf8')) : []);
const redirects = (await import(at('vendor/ublock/redirect-resources.js'))).default;
const warFiles = new Set(await readdir(at('vendor/ublock/war')));
const alias = new Map();
for (const [file, d] of redirects) {
  if (!warFiles.has(file)) continue;
  alias.set(file, file);
  if (file.endsWith('.js')) alias.set(file.slice(0, -3), file);
  for (const a of [d.alias ?? []].flat()) alias.set(a, file);
}
const usedWar = new Set();
const blockedHosts = new Set(Object.values(groups).flatMap(g => g.network.filter(f => f.host && !f.allow && !f.redirect).map(f => f.host)));
const popups = new Set(), popupAllow = new Set();
const cosmeticOff = { generic: new Set(), specific: new Set(), all: new Set() };
const report = { fecha: new Date().toISOString(), grupos: {} };
const rulesets = [];
let regexCount = 0;
for (const [id, g] of Object.entries(groups)) {
  const rules = [];
  for (const f of g.network) {
    if (f.cosmeticOff) {
      if (f.allow) for (const h of [f.host, ...f.initiators].filter(Boolean)) cosmeticOff[f.cosmeticOff].add(h);
      if (!f.types.size) continue;
    }
    if (f.popup) {
      if (f.host && !f.initiators.length) (f.allow ? popupAllow : popups).add(f.host);
      if (!f.types.size) continue;
    }
    const r = toRules(f, { alias, usedWar, blockedHosts, badRegex });
    if (r.skip) skip(r.skip); else rules.push(r);
  }
  const merged = mergeRules(rules);
  regexCount += merged.filter(r => r.condition.regexFilter).length;
  report.grupos[id] = { filtrosDeRed: rules.length, reglas: merged.length };
  await writeFile(new URL(`rules/${id}.json`, out), JSON.stringify(merged));
  rulesets.push({ id, enabled: GROUPS[id].enabled, path: `rules/${id}.json` });
}
if (regexCount > 1000) throw new Error(`Demasiadas reglas regex: ${regexCount}`);
for (const h of popupAllow) popups.delete(h);

// --- Filtros cosméticos y scriptlets --------------------------------------
const cosmeticStats = await buildCosmetics(groups, cosmeticOff, new URL('cosmetic/', out));
const { index, stats: scriptletStats } = await buildScriptlets(groups, at, new URL('scriptlets/', out), skip);
for (const [i, hosts] of index.entries()) await writeFile(new URL(`scriptlets/hosts-${i}.json`, out), JSON.stringify(hosts));
await writeFile(new URL('popups.json', out), JSON.stringify([...popups]));
for (const [id] of Object.entries(groups)) Object.assign(report.grupos[id], cosmeticStats[id], scriptletStats[id]);
report.dominiosEmergentes = popups.size;
report.reglasRegex = regexCount;
report.omitidos = Object.fromEntries(Object.entries(skipped).sort((a, b) => b[1] - a[1]));

// --- Empaquetado ----------------------------------------------------------
for (const f of usedWar) await cp(at(`vendor/ublock/war/${f}`), new URL(`war/${f}`, out));
await cp(at('src/'), out, { recursive: true, filter: s => !s.endsWith('manifest.json') });
await cp(at('LICENSE'), new URL('LICENSE.txt', out));
await cp(at('AVISOS.txt'), new URL('AVISOS.txt', out));
const { version } = JSON.parse(await readFile(at('package.json'), 'utf8'));
await writeFile(new URL('info.json', out), JSON.stringify({ version, ...report }));

const base = JSON.parse(await readFile(at('src/manifest.json'), 'utf8'));
base.version = version;
base.declarative_net_request = { rule_resources: rulesets };
base.web_accessible_resources = [{ resources: ['war/*'], matches: ['<all_urls>'] }];
const variants = {
  chromium: {
    ...base, minimum_chrome_version: '122',
    background: { service_worker: 'background.js', type: 'module' },
    permissions: [...base.permissions, 'system.memory'],
  },
  firefox: {
    ...base, background: { scripts: ['background.js'], type: 'module' },
    browser_specific_settings: {
      gecko: { id: 'ligero@ligero.extension', strict_min_version: '128.0', data_collection_permissions: { required: ['none'] } },
    },
  },
};
for (const [name, manifest] of Object.entries(variants)) {
  await cp(out, at(`dist/${name}/`), { recursive: true });
  await writeFile(at(`dist/${name}/manifest.json`), JSON.stringify(manifest, null, 2));
}
await rm(out, { recursive: true });
console.log(JSON.stringify(report, null, 1));
