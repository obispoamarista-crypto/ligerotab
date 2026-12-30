// Funciones de nombres de dominio compartidas por la compilación y el navegador.
// En cuántos archivos se reparten los filtros por sitio.
export const COSMETIC_SHARDS = 64;
export const SCRIPTLET_SHARDS = 16;

const SECOND_LEVEL = new Set(['co', 'com', 'net', 'org', 'gob', 'gov', 'gouv', 'edu', 'ac', 'ne', 'or', 'go', 'nom', 'mil']);

/** Número de etiquetas del sufijo público (aproximación: "com" = 1, "com.mx" = 2). */
const suffixLength = labels => {
  const n = labels.length;
  return n > 2 && labels[n - 1].length === 2 && SECOND_LEVEL.has(labels[n - 2]) ? 2 : 1;
};

/** Etiqueta principal: "www.ejemplo.com.mx" → "ejemplo"; "ejemplo.*" → "ejemplo". */
export function baseLabel(host) {
  const labels = host.split('.');
  return labels[Math.max(0, labels.length - suffixLength(labels) - 1)];
}

/** El propio host, sus dominios padre y las formas con comodín ("ejemplo.*"). */
export function hostCandidates(host) {
  const labels = host.split('.');
  const out = [];
  for (let i = 0; i < labels.length; i++) out.push(labels.slice(i).join('.'));
  const stem = labels.slice(0, labels.length - suffixLength(labels));
  for (let i = 0; i < stem.length; i++) out.push(stem.slice(i).join('.') + '.*');
  return out;
}

export function shardOf(host, count) {
  let h = 0;
  for (const c of baseLabel(host)) h = (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0;
  return h % count;
}

/** ¿host es domain o un subdominio suyo? */
export const isWithin = (host, domain) => host === domain || host.endsWith('.' + domain);
export const matchesAny = (host, domains) => domains.some(d => isWithin(host, d));
