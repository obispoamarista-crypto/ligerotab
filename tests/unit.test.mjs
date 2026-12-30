import test from 'node:test';
import assert from 'node:assert/strict';
import { activeLines, compileSelector, opensPaywall, parseArgs, parseLine } from '../scripts/parse.mjs';
import { mergeRules, toRules } from '../scripts/dnr.mjs';
import { baseLabel, hostCandidates, matchesAny } from '../src/hosts.js';
import { parseSite } from '../src/settings.js';

const ctx = { alias: new Map([['noopjs', 'noop.js']]), usedWar: new Set(), blockedHosts: new Set(['ads.com']), badRegex: new Set() };
const rule = line => toRules(parseLine(line), ctx);

test('red: dominio, tipos, terceros y dominios de origen', () => {
  assert.deepEqual(rule('||ads.com^$script,third-party,domain=a.com|~b.a.com'), {
    priority: 10, action: { type: 'block' },
    condition: { requestDomains: ['ads.com'], initiatorDomains: ['a.com'], excludedInitiatorDomains: ['b.a.com'], domainType: 'thirdParty', resourceTypes: ['script'] },
  });
});
test('red: las excepciones ganan a los bloqueos, e important gana a las excepciones', () => {
  const p = l => rule(l).priority;
  assert.ok(p('@@||ads.com^$script') > p('||ads.com^'));
  assert.ok(p('||ads.com^$important') > p('@@||ads.com^$script'));
});
test('red: un patrón con ruta no se convierte en bloqueo de todo el dominio', () => {
  assert.equal(rule('||x.com/ads/').condition.urlFilter, '||x.com/ads/');
  assert.equal(rule('||x.com/ads/').condition.requestDomains, undefined);
  assert.equal(rule('||x.com').condition.requestDomains, undefined);
});
test('red: un filtro sin alcance se descarta', () => assert.equal(rule('*$script').skip, 'demasiado-general'));
test('red: redirección', () => assert.equal(rule('||ads.com/a.js$script,redirect=noopjs:10').action.redirect.extensionPath, '/war/noop.js'));
test('red: compactar conserva los dominios y no mezcla condiciones', () => {
  const m = mergeRules(['||a.com^', '||b.com^', '||x.b.com^', '||c.com^$script'].map(rule));
  assert.deepEqual(m.map(r => r.condition.requestDomains), [['a.com', 'b.com'], ['c.com']]);
});
test('cosméticos: separa operaciones y rechaza lo que no entiende', () => {
  assert.deepEqual(compileSelector('.a:has(> .b)'), { kind: 'hide', selector: '.a:has(> .b)' });
  assert.deepEqual(JSON.parse(compileSelector('.a:has-text(/x (y)/):upward(2)').selector), [['css', '.a'], ['has-text', '/x (y)/'], ['upward', '2']]);
  assert.equal(compileSelector('.a:style(color: red)').selector, '.a{color: red}');
  assert.equal(compileSelector('.a:style(background: url(//x))'), null);
  assert.equal(compileSelector('.a{} b'), null);
  assert.equal(compileSelector('.a:xpath(//b)'), null);
});
test('cosméticos: dominios incluidos y excluidos', () => {
  const f = parseLine('a.com,~b.a.com##.ad');
  assert.deepEqual([f.include, f.exclude, f.selector], [['a.com'], ['b.a.com'], '.ad']);
});
test('scriptlets: comas escapadas y comillas', () => {
  assert.deepEqual(parseArgs(String.raw`a, b\,c, '"x", y', `), ['a', 'b,c', '"x", y', '']);
});
test('preprocesador', () => {
  assert.deepEqual([...activeLines('!#if env_firefox\na\n!#else\nb\n!#endif\n! c\nd')], ['b', 'd']);
});
test('dominios', () => {
  assert.equal(baseLabel('www.tienda.com.mx'), 'tienda');
  assert.equal(baseLabel('tienda.*'), 'tienda');
  assert.ok(hostCandidates('www.tienda.com.mx').includes('tienda.*'));
  assert.equal(matchesAny('malejemplo.com', ['ejemplo.com']), false);
  assert.equal(parseSite('https://www.ejemplo.com/a?b'), 'ejemplo.com');
  assert.equal(parseSite('hola mundo'), '');
});

test('omite los filtros que abren muros de pago y conserva los de anuncios y cookies', () => {
  for (const l of ['newyorker.com##+js(set, paywallGateway.truncateContent, noopFunc)', '||tinypass.com^$domain=crosswalk.com',
    'examiner.com.au##.subscriber-hider:style(display:inherit!important)']) assert.ok(opensPaywall(l), l);
  for (const l of ['lance.com.br##.paywall-content > section.w-full:has(> #native-ad)', '@@||static.folha.uol.com.br/paywall/*/publicidade.ads.js',
    'mundodeportivo.com##+js(trusted-click-element, [data-paywall-notifier="consent-agreetoall"], , 1000)', '||ads.com^$script,to=~poool.fr', '||ads.com^']) assert.ok(!opensPaywall(l), l);
});
