import { load, save, hostOf, siteOf } from './settings.js';
import { isWithin, matchesAny } from './hosts.js';
import { REASONS, canSleep, freeMemory, sweep } from './memory.js';

const $ = id => document.getElementById(id);
const plural = (n, one, many) => `${n.toLocaleString('es')} ${n === 1 ? one : many}`;
const gb = b => (b / 2 ** 30).toLocaleString('es', { maximumFractionDigits: 1 });

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const host = hostOf(tab?.url ?? '');
const site = siteOf(host);

async function blockedCount() {
  try {
    const { rulesMatchedInfo } = await chrome.declarativeNetRequest.getMatchedRules({ tabId: tab.id });
    return rulesMatchedInfo.filter(r => r.rule.rulesetId !== '_dynamic').length;
  } catch { return null; } // Firefox no ofrece el recuento
}

async function drawBlock() {
  const s = await load();
  const paused = !!host && matchesAny(host, s.paused);
  $('site').textContent = site || 'Página del navegador';
  $('shield').checked = !!host && !paused;
  $('shield').disabled = !host;
  $('pick').disabled = !host || paused;
  if (!host) { $('state').textContent = 'Aquí no se puede bloquear: el navegador no lo permite.'; return; }
  if (paused) { $('state').textContent = 'En pausa en este sitio.'; return; }
  const n = await blockedCount();
  $('state').textContent = n === null ? 'Bloqueo activo en este sitio.'
    : n ? `${plural(n, 'petición filtrada', 'peticiones filtradas')} en los últimos 5 minutos.` : 'Nada que bloquear por ahora en esta página.';
}

async function drawMemory() {
  if (!canSleep) { $('memory').hidden = true; return; }
  const s = await load();
  const tabs = await chrome.tabs.query({});
  const isAsleep = t => t.discarded || t.status === 'unloaded';
  $('asleep').textContent = tabs.filter(isAsleep).length;
  $('of').textContent = `de ${plural(tabs.length, 'pestaña dormida', 'pestañas dormidas')}`;
  $('tabs').replaceChildren(...tabs.slice(0, 120).map(t => {
    const i = document.createElement('i');
    if (isAsleep(t)) i.className = 'z';
    return i;
  }));
  $('limit').value = String(s.memory.limit);
  $('neverRow').hidden = !host;
  $('never').checked = matchesAny(host, s.memory.never);
  const free = await freeMemory();
  $('ram').textContent = free ? `${gb(free.available)} de ${gb(free.capacity)} GB libres` : '';
  $('minutes').value = String(s.memory.minutes);
  $('foot').hidden = s.memory.on;
  $('foot').textContent = 'El modo automático está apagado en Ajustes.';
}

async function drawSaver() {
  const s = await load();
  $('max').checked = s.max;
  $('mediaRow').hidden = !s.max || !host;
  $('media').checked = matchesAny(host, s.media);
}

/** Añade el sitio a una lista, o quita de ella cualquier entrada que lo cubra. */
const toggled = (list, on) => (on ? [...list, site] : list.filter(d => !isWithin(host, d)));

$('shield').onchange = async e => {
  const s = await load();
  await save({ paused: toggled(s.paused, !e.target.checked) });
  await drawBlock();
  $('state').textContent = 'Recargando la página…';
  reloadSoon(); // deja que se apliquen las reglas nuevas
};
const reloadSoon = () => { if (host) setTimeout(() => chrome.tabs.reload(tab.id), 400); };
$('max').onchange = async e => {
  await save({ max: e.target.checked });
  await Promise.all([drawSaver(), drawMemory()]);
  reloadSoon();
};
$('media').onchange = async e => {
  await save({ media: toggled((await load()).media, e.target.checked) });
  reloadSoon();
};
for (const key of ['limit', 'minutes']) $(key).onchange = async e => {
  await save({ memory: { ...(await load()).memory, [key]: Number(e.target.value) } });
  await drawMemory();
};
$('never').onchange = async e => {
  const { memory } = await load();
  await save({ memory: { ...memory, never: toggled(memory.never, e.target.checked) } });
};
$('pick').onclick = async () => {
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['picker.js'] });
    window.close();
  } catch { $('state').textContent = 'Esta página no permite ocultar elementos.'; }
};
$('sleep').onclick = async e => {
  e.target.disabled = true;
  $('result').hidden = false;
  $('result').textContent = 'Comprobando qué pestañas pueden dormir…';
  const { slept, kept } = await sweep({ force: true });
  const why = Object.entries(kept).filter(([r]) => !['activa', 'dormida', 'interna'].includes(r)).map(([r, n]) => `${REASONS[r].toLowerCase()} (${n})`);
  $('result').textContent = (slept ? `${plural(slept, 'pestaña dormida', 'pestañas dormidas')} ahora.` : 'No había más pestañas que dormir.')
    + (why.length ? ` Siguen despiertas: ${why.join(', ')}.` : '');
  e.target.disabled = false;
  await drawMemory();
};
$('options').onclick = () => { chrome.runtime.openOptionsPage(); window.close(); };

await Promise.all([drawBlock(), drawSaver(), drawMemory()]);
