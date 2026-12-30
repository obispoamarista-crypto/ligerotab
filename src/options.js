import { load, save, parseSite } from './settings.js';
import { canSleep } from './memory.js';

const $ = id => document.getElementById(id);
const GROUPS = {
  anuncios: ['Anuncios', 'EasyList y los filtros de uBlock Origin. Incluye sitios peligrosos.'],
  privacidad: ['Rastreadores', 'EasyPrivacy: medidores de audiencia y seguimiento entre sitios.'],
  espanol: ['Sitios en español y portugués', 'Lista regional de AdGuard.'],
  cookies: ['Avisos de cookies', 'Los oculta o los rechaza. En algún sitio puede impedir iniciar sesión.'],
};

let timer;
const store = async patch => {
  await save(patch);
  $('saved').hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => { $('saved').hidden = true; }, 1200);
};

function toggle(title, note, checked, onChange) {
  const label = document.createElement('label');
  label.className = 'item row';
  const text = document.createElement('span');
  const small = document.createElement('small');
  small.textContent = note;
  text.append(title, small);
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.className = 'switch';
  input.checked = checked;
  input.onchange = () => onChange(input.checked);
  label.append(text, input);
  return label;
}

const s = await load();
$('groups').append(
  ...Object.entries(GROUPS).map(([id, [title, note]]) => toggle(title, note, s.groups[id],
    async on => store({ groups: { ...(await load()).groups, [id]: on } }))),
  toggle('Ventanas emergentes', 'Cierra las que llevan a dominios de publicidad conocidos.', s.popups, on => store({ popups: on })),
);

const setMemory = async patch => store({ memory: { ...(await load()).memory, ...patch } });
for (const el of document.querySelectorAll('[data-mem]')) {
  el.checked = s.memory[el.dataset.mem];
  el.disabled = !canSleep;
  el.onchange = () => setMemory({ [el.dataset.mem]: el.checked });
}
$('minutes').value = String(s.memory.minutes);
$('minutes').disabled = !canSleep;
$('minutes').onchange = e => setMemory({ minutes: Number(e.target.value) });
$('limit').value = String(s.memory.limit);
$('limit').disabled = !canSleep;
$('limit').onchange = e => setMemory({ limit: Number(e.target.value) });
$('pressureRow').hidden = !chrome.system?.memory;

function siteList(id, list, write) {
  $(id).value = list.join('\n');
  $(id).onchange = async () => {
    const lines = $(id).value.split('\n').map(l => l.trim()).filter(Boolean);
    const bad = lines.filter(l => !parseSite(l));
    $(`${id}Err`).textContent = bad.length ? `No parece un sitio: ${bad.join(', ')}. Corrígelo para guardar.` : '';
    if (bad.length) return;
    const clean = [...new Set(lines.map(parseSite))];
    $(id).value = clean.join('\n');
    await write(clean);
  };
}
$('max').checked = s.max;
$('max').onchange = e => store({ max: e.target.checked });
siteList('media', s.media, media => store({ media }));
siteList('paused', s.paused, paused => store({ paused }));
siteList('never', s.memory.never, never => setMemory({ never }));

async function drawHidden() {
  const { hidden } = await load();
  const ul = document.createElement('ul');
  for (const [site, list] of Object.entries(hidden)) for (const sel of list) {
    const li = document.createElement('li');
    li.className = 'row';
    const text = document.createElement('span');
    const code = document.createElement('code');
    code.textContent = sel;
    text.append(`${site}: `, code);
    const b = document.createElement('button');
    b.className = 'btn';
    b.textContent = 'Volver a mostrar';
    b.onclick = async () => {
      const cur = (await load()).hidden;
      const rest = (cur[site] ?? []).filter(x => x !== sel);
      const next = { ...cur, [site]: rest };
      if (!rest.length) delete next[site];
      await store({ hidden: next });
      drawHidden();
    };
    li.append(text, b);
    ul.append(li);
  }
  $('hidden').replaceChildren(ul.children.length ? ul : 'Ninguno. Desde el panel de Ligeroweb puedes ocultar cualquier parte de una página.');
}
drawHidden();

const info = await (await fetch('info.json')).json();
const { sleptTotal = 0 } = await chrome.storage.local.get('sleptTotal');
const filters = Object.values(info.grupos).reduce((n, g) => n + g.filtrosDeRed + g.ocultarGenericos + g.ocultarPorSitio + g.scriptlets, 0);
$('about').textContent = `Versión ${info.version}, con ${filters.toLocaleString('es')} filtros del ${new Date(info.fecha).toLocaleDateString('es', { dateStyle: 'long' })}. `
  + `Ha dormido ${sleptTotal.toLocaleString('es')} pestañas en total. No envía ningún dato: todo ocurre en tu navegador. `
  + 'Software libre (GPL-3.0). Usa filtros de EasyList, uBlock Origin y AdGuard, y funciones de uBlock Origin.';
