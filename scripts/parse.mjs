// Lee listas en sintaxis Adblock Plus / uBlock Origin y las separa en filtros de red y cosméticos.
const ENV = new Set(['ext_ublock', 'ext_ubol', 'env_mv3', 'env_chromium', 'cap_user_stylesheet', 'true']);

function evalCondition(expr) {
  return expr.replace(/[()]/g, '').split('||').some(part =>
    part.split('&&').every(term => {
      const t = term.trim();
      return t.startsWith('!') ? !ENV.has(t.slice(1).trim()) : ENV.has(t);
    }));
}

export function* activeLines(text) {
  const stack = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('!#if')) { stack.push(evalCondition(line.slice(4).trim())); continue; }
    if (line.startsWith('!#else')) { stack.push(!stack.pop()); continue; }
    if (line.startsWith('!#endif')) { stack.pop(); continue; }
    if (stack.includes(false)) continue;
    if (!line || line.startsWith('!') || /^\[adblock/i.test(line)) continue;
    if (/^#(\s|$)/.test(line)) continue;
    yield line;
  }
}

// Chrome Web Store prohíbe facilitar el acceso a contenido de pago: se omiten los filtros que abren muros de pago o de
// suscripción. Se conservan los que solo quitan anuncios o medición, aceptan cookies o son excepciones.
const PAYWALL = /paywall|tinypass\.com|piano\.js|poool|subscriber-hider|subscribe-truncate/i;
const HARMLESS = /trusted-click-element|\.paywall-content >|paywall-analytics|adblock_paywall/i;
export function opensPaywall(line) {
  if (line.startsWith('@@') || line.includes('#@#') || HARMLESS.test(line)) return false;
  const c = COSMETIC.exec(line);
  return PAYWALL.test(c ? c[3] : line.replace(/\$[^$]*$/, ''));
}

const COSMETIC = /^([^/|@"!]*?|(?:[^,]*\/[^#]*\/[^#]*))(#@?[$%?]{0,2}#)(.+)$/;

export function parseLine(line, opts = {}) {
  const c = COSMETIC.exec(line);
  if (c) return parseCosmetic(c[1], c[2], c[3]);
  return parseNetwork(line, opts);
}

function parseCosmetic(domainPart, sep, body) {
  if (sep.includes('%') || (sep.includes('$') && !sep.includes('?'))) return { skip: 'sintaxis-adguard' };
  if (sep.includes('$')) return { skip: 'sintaxis-adguard' };
  const exception = sep.includes('@');
  const include = [], exclude = [];
  let skipped = false;
  for (let d of domainPart.split(',')) {
    d = d.trim().toLowerCase();
    if (!d || d === '*') continue;
    if (d.includes('/') || d.includes('>') || d.includes('[')) { skipped = true; continue; }
    (d[0] === '~' ? exclude : include).push(d.replace(/^~/, ''));
  }
  if (skipped && !include.length) return { skip: 'dominio-regex' };
  if (body.startsWith('^')) return { skip: 'filtrado-html' };
  if (body.startsWith('+js(')) {
    if (!body.endsWith(')')) return { skip: 'scriptlet-invalido' };
    return { type: 'scriptlet', exception, include, exclude, args: parseArgs(body.slice(4, -1)) };
  }
  const sel = compileSelector(body);
  return sel ? { type: 'cosmetic', exception, include, exclude, ...sel } : { skip: 'selector-no-soportado' };
}

/** Separa los argumentos de +js(...): comas escapadas y argumentos entre comillas. */
export function parseArgs(text) {
  const out = [];
  let i = 0;
  while (i <= text.length) {
    while (text[i] === ' ') i++;
    const q = text[i];
    if (q === '"' || q === "'" || q === '`') {
      let j = i + 1;
      while (j < text.length && !(text[j] === q && text[j - 1] !== '\\')) j++;
      const rest = /^\s*(,|$)/.exec(text.slice(j + 1));
      if (j < text.length && rest) {
        out.push(text.slice(i + 1, j).replaceAll('\\' + q, q));
        i = j + 1 + rest[0].length;
        if (rest[1] === '') break;
        continue;
      }
    }
    let j = i, arg = '';
    while (j < text.length && text[j] !== ',') {
      if (text[j] === '\\' && text[j + 1] === ',') { arg += ','; j += 2; } else arg += text[j++];
    }
    out.push(arg.trim());
    if (j >= text.length) break;
    i = j + 1;
  }
  return out;
}

const PROCEDURAL = ['has-text', 'upward', 'remove', 'style', 'remove-attr', 'remove-class', 'matches-path', 'min-text-length'];
const UNSUPPORTED = /:(xpath|matches-css(-before|-after)?|matches-attr|matches-media|matches-prop|others|watch-attr|shadow|-abp-properties|if|if-not|nth-ancestor)\(/;

/** Divide el selector en CSS puro y una cadena de operaciones de primer nivel. */
export function compileSelector(body) {
  body = body.replaceAll(':-abp-has(', ':has(').replaceAll(':-abp-contains(', ':has-text(').replaceAll(':contains(', ':has-text(');
  if (UNSUPPORTED.test(body) || /[{}]/.test(body.replace(/:style\(.*\)$/, ''))) return null;
  const steps = [];
  let css = '', depth = 0, quote = '';
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '\\') { css += ch + (body[++i] ?? ''); continue; }
    if (quote) { if (ch === quote) quote = ''; css += ch; continue; }
    if (ch === '"' || ch === "'") { quote = ch; css += ch; continue; }
    if (ch === ':') {
      const m = /^:([a-z-]+)\(/.exec(body.slice(i));
      if (m && PROCEDURAL.includes(m[1])) {
        if (depth) return null;
        const end = closing(body, i + m[0].length, m[1] === 'has-text' || m[1] === 'style');
        if (end < 0) return null;
        if (css.trim()) steps.push(['css', css]);
        css = '';
        steps.push([m[1], unquote(body.slice(i + m[0].length, end))]);
        i = end;
        continue;
      }
    }
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    css += ch;
  }
  if (depth || quote) return null;
  if (!steps.length) return { kind: 'hide', selector: css.trim() };
  if (css.trim()) steps.push(['css', css]);
  if (steps[0][0] !== 'css') {
    if (steps[0][0] !== 'matches-path') return null;
    if (steps[1]?.[0] !== 'css') return null;
  }
  if (steps.length === 2 && steps[0][0] === 'css' && steps[1][0] === 'style') {
    const decl = steps[1][1];
    if (/[{}]|url\(|@import|\\/i.test(decl)) return null;
    return { kind: 'style', selector: `${steps[0][1].trim()}{${decl}}` };
  }
  return { kind: 'procedural', selector: JSON.stringify(steps) };
}

const unquote = s => (/^(["']).*\1$/.test(s) ? s.slice(1, -1) : s);

function closing(s, from, loose) {
  // Un argumento /regex/ o texto libre puede llevar paréntesis: se prueba el equilibrio y luego el último ")".
  let depth = 1;
  for (let i = from; i < s.length; i++) {
    if (s[i] === '\\') { i++; continue; }
    if (s[i] === '(') depth++;
    if (s[i] === ')' && --depth === 0) return i;
  }
  return loose && s.endsWith(')') ? s.length - 1 : -1;
}

const TYPES = {
  script: 'script', image: 'image', stylesheet: 'stylesheet', css: 'stylesheet', font: 'font', media: 'media',
  object: 'object', xmlhttprequest: 'xmlhttprequest', xhr: 'xmlhttprequest', subdocument: 'sub_frame', frame: 'sub_frame',
  websocket: 'websocket', ping: 'ping', beacon: 'ping', other: 'other', document: 'main_frame', doc: 'main_frame',
};
export const ALL_TYPES = ['main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font', 'object', 'xmlhttprequest', 'ping', 'media', 'websocket', 'other'];
const COSMETIC_OFF = { ghide: 'generic', generichide: 'generic', ehide: 'all', elemhide: 'all', shide: 'specific', specifichide: 'specific' };
export const HOSTNAME = /^(?=.{1,253}$)([a-z0-9_]([a-z0-9_-]*[a-z0-9_])?\.)+[a-z0-9-]{2,}$/;

function splitOptions(line) {
  // El "$" de opciones es el último que no pertenece a una expresión regular.
  if (/^\/.*\/$/.test(line)) return [line, ''];
  for (let i = line.lastIndexOf('$'); i >= 0; i = line.lastIndexOf('$', i - 1)) {
    const opts = line.slice(i + 1);
    if (/^~?[a-z0-9_-]+(=|,|$)/i.test(opts) && !/^\/?$/.test(opts)) return [line.slice(0, i), opts];
    if (i === 0) break;
  }
  return [line, ''];
}

function parseNetwork(line, { bareHosts = false } = {}) {
  const f = {
    type: 'network', allow: false, pattern: '', regex: null, types: new Set(), notTypes: new Set(),
    initiators: [], notInitiators: [], targets: [], notTargets: [], methods: [], notMethods: [],
  };
  if (line.startsWith('@@')) { f.allow = true; line = line.slice(2); }
  let [pattern, optText] = splitOptions(line);
  const opts = optText ? optText.split(/(?<!\\),/).map(s => s.trim()).filter(Boolean) : [];
  const keep = opts.filter(o => o !== 'badfilter').sort().join(',');
  f.key = `${f.allow ? '@@' : ''}${pattern}$${keep}`;
  for (const opt of opts) {
    const eq = opt.indexOf('=');
    const rawName = (eq < 0 ? opt : opt.slice(0, eq)).toLowerCase();
    const value = eq < 0 ? '' : opt.slice(eq + 1);
    const neg = rawName.startsWith('~');
    const name = neg ? rawName.slice(1) : rawName;
    if (/^_+$/.test(name) || name === 'reason') continue;
    if (name === 'badfilter') f.bad = true;
    else if (name === 'important') f.important = true;
    else if (name === 'match-case') f.matchCase = true;
    else if (name === 'third-party' || name === '3p') f.party = neg ? 'firstParty' : 'thirdParty';
    else if (name === 'first-party' || name === '1p' || name === 'strict1p') f.party = neg ? 'thirdParty' : 'firstParty';
    else if (name === 'strict3p') f.party = 'thirdParty';
    else if (TYPES[name]) (neg ? f.notTypes : f.types).add(TYPES[name]);
    else if (name === 'all') { ALL_TYPES.forEach(t => f.types.add(t)); f.popup = true; }
    else if (name === 'popup' || name === 'popunder') { if (!neg) f.popup = true; }
    else if (COSMETIC_OFF[name]) f.cosmeticOff = COSMETIC_OFF[name];
    else if (name === 'domain' || name === 'from') { if (!hostList(value, f.initiators, f.notInitiators)) return { skip: 'dominio-regex' }; }
    else if (name === 'to') { if (!hostList(value, f.targets, f.notTargets)) return { skip: 'dominio-regex' }; }
    else if (name === 'denyallow') hostList(value, f.notTargets, f.notTargets);
    else if (name === 'method') value.split('|').forEach(m => (m[0] === '~' ? f.notMethods : f.methods).push(m.replace('~', '').toLowerCase()));
    else if (name === 'redirect' || name === 'redirect-rule' || name === 'rewrite') {
      f.redirect = value.replace(/:\d+$/, '');
      f.onlyRedirect = name === 'redirect-rule';
    } else if (name === 'empty' || name === 'mp4') f.redirect = name === 'mp4' ? 'noopmp4-1s' : 'nooptext';
    else if (name === 'removeparam' || name === 'queryprune') f.removeparam = value || '*';
    else if (name === 'csp') f.csp = value;
    else return { skip: `opcion-${name}` };
  }
  if (f.onlyRedirect && f.allow) return { skip: 'excepcion-redirect' };
  if (/^\/.+\/$/.test(pattern)) f.regex = pattern.slice(1, -1);
  else {
    pattern = pattern.replace(/^\*+(?!$)|(?<!^)\*+$/g, '');
    if (pattern === '*') pattern = '';
    const host = /^\|\|([^/^*|:?]+)\^?\|?$/.exec(pattern)?.[1]?.toLowerCase();
    const anchored = host && (pattern.includes('^') || pattern.endsWith('|') === false) ? host : null;
    if (anchored && pattern.endsWith('^') && HOSTNAME.test(anchored)) f.host = anchored;
    else if (bareHosts && HOSTNAME.test(pattern)) f.host = pattern;
    else f.pattern = pattern;
  }
  return f;
}

function hostList(value, yes, no) {
  let any = false, bad = false;
  for (let d of value.toLowerCase().split('|')) {
    d = d.trim();
    if (!d) continue;
    if (d.includes('/')) { bad = true; continue; }
    any = true;
    (d[0] === '~' ? no : yes).push(d.replace('~', ''));
  }
  return !(bad && !yes.length) && (any || !bad);
}
