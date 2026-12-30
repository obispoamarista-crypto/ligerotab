// Ahorro de memoria: descarga las pestañas inactivas sin tocar las que perderían algo.
import { load, hostOf } from './settings.js';
import { matchesAny } from './hosts.js';

export const canSleep = typeof chrome.tabs?.discard === 'function';

// Una videollamada silenciada no emite sonido, así que se protege por sitio.
const CALLS = ['meet.google.com', 'zoom.us', 'teams.microsoft.com', 'teams.live.com', 'webex.com', 'whereby.com', 'meet.jit.si', 'discord.com', 'messenger.com'];
const LOW_MEMORY = 0.12;
const PRESSURE_MINUTES = 5;
const MAX_MINUTES = 2;
const MAX_AWAKE = 5;

export const REASONS = {
  activa: 'Está a la vista',
  dormida: 'Ya está dormida',
  interna: 'Página del navegador',
  cargando: 'Todavía está cargando',
  fijada: 'Pestaña fijada',
  sonido: 'Reproduce sonido o vídeo',
  llamada: 'Sitio de videollamadas',
  sitio: 'Sitio que nunca duerme',
  formulario: 'Tiene texto sin enviar',
  noResponde: 'No se pudo comprobar',
};

/** Motivo por el que una pestaña no debe dormir, según lo que sabe el navegador; null si puede. */
export function protection(tab, memory) {
  if (tab.discarded || tab.status === 'unloaded') return 'dormida';
  if (tab.active) return 'activa';
  const host = hostOf(tab.url);
  if (!host) return 'interna';
  if (tab.status === 'loading') return 'cargando';
  if (tab.autoDiscardable === false) return 'sitio';
  if (memory.pinned && tab.pinned) return 'fijada';
  if (memory.audio && tab.audible) return 'sonido';
  if (matchesAny(host, CALLS)) return 'llamada';
  if (matchesAny(host, memory.never)) return 'sitio';
  return null;
}

// Se ejecuta dentro de cada marco de la página, en el mundo aislado de content.js.
function probe() {
  const playing = [...document.querySelectorAll('video,audio')].some(m => !m.paused && !m.ended && m.readyState > 2 && (!m.muted || m.controls))
    || !!document.pictureInPictureElement;
  return { visible: document.visibilityState === 'visible', playing, unsaved: globalThis.__ligeroUnsaved?.() ?? null };
}

async function inspect(tab, memory) {
  let frames;
  try {
    frames = await Promise.race([
      chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: probe }),
      new Promise((_, no) => setTimeout(no, 2000)),
    ]);
  } catch { return 'noResponde'; }
  const all = frames.map(f => f.result).filter(Boolean);
  if (!all.length) return 'noResponde';
  if (all.some(r => r.visible)) return 'activa';
  if (memory.audio && all.some(r => r.playing)) return 'sonido';
  if (memory.forms) {
    if (all.some(r => r.unsaved)) return 'formulario';
    // Abierta antes de instalar la extensión: no hay forma de saber si se escribió algo.
    if (all.every(r => r.unsaved === null)) return 'noResponde';
  }
  return null;
}

/** Minutos sin uso tras los que duerme una pestaña. */
export const idleMinutes = ({ max, memory }) => (max ? Math.min(MAX_MINUTES, memory.minutes) : memory.minutes);

/** Pestañas despiertas permitidas a la vez; Infinity si no hay límite. */
export const awakeLimit = ({ max, memory }) => Math.min(memory.limit || Infinity, max ? MAX_AWAKE : Infinity);

export const isAwake = tab => !tab.discarded && tab.status !== 'unloaded' && !!hostOf(tab.pendingUrl || tab.url);

/** Fracción de RAM libre, o null si el navegador no la ofrece. */
export async function freeMemory() {
  if (!chrome.system?.memory) return null;
  const { capacity, availableCapacity } = await chrome.system.memory.getInfo();
  return { capacity, available: availableCapacity, ratio: availableCapacity / capacity };
}

/** Anota cuándo se deja una pestaña, para contar el tiempo sin uso desde ese momento. */
export async function noteActivated(tabId, windowId) {
  const { seen = {}, front = {} } = await chrome.storage.session.get(['seen', 'front']);
  const now = Date.now();
  if (front[windowId]) seen[front[windowId]] = now;
  seen[tabId] = now;
  await chrome.storage.session.set({ seen, front: { ...front, [windowId]: tabId } });
}

/**
 * Duerme las pestañas que cumplen el tiempo de inactividad.
 * Con force se ignora el tiempo, pero nunca las protecciones.
 */
export async function sweep({ force = false, now = Date.now() } = {}) {
  const result = { slept: 0, kept: {} };
  const settings = await load();
  const { memory } = settings;
  if (!canSleep || (!memory.on && !force)) return result;

  // lastAccessed marca cuándo se abrió la pestaña, no cuándo se dejó: se anota cuáles siguen a la vista.
  const { seen = {} } = await chrome.storage.session.get('seen');
  const tabs = await chrome.tabs.query({});
  const fresh = {};
  for (const t of tabs) {
    if (t.active) fresh[t.id] = now; else if (seen[t.id]) fresh[t.id] = seen[t.id];
  }
  await chrome.storage.session.set({ seen: fresh });

  let minutes = idleMinutes(settings);
  if (memory.pressure && !force) {
    const free = await freeMemory();
    if (free && free.ratio < LOW_MEMORY) minutes = Math.min(minutes, PRESSURE_MINUTES);
  }
  const lastUse = t => Math.max(t.lastAccessed ?? now, fresh[t.id] ?? 0);
  const sleepOne = async tab => {
    let reason = protection(tab, memory) ?? await inspect(tab, memory);
    if (!reason) {
      // La persona pudo volver a la pestaña mientras se comprobaba.
      const current = await chrome.tabs.get(tab.id).catch(() => null);
      if (!current || current.active) reason = 'activa';
    }
    if (!reason) {
      try { await chrome.tabs.discard(tab.id); result.slept++; return true; } catch { reason = 'noResponde'; }
    }
    result.kept[reason] = (result.kept[reason] ?? 0) + 1;
    return false;
  };
  const due = tabs.filter(t => force || now - lastUse(t) >= minutes * 60_000);
  await Promise.all(due.map(sleepOne));
  // Con «solo la visible» el tiempo elegido ya decide cuándo duermen las demás.
  const limit = awakeLimit(settings);
  if (!force && limit > 1) {
    const awake = tabs.filter(t => isAwake(t) && !due.includes(t));
    let over = awake.length - limit;
    // De una en una, de la menos usada a la más reciente: las protegidas se saltan.
    for (const t of awake.sort((a, b) => lastUse(a) - lastUse(b))) {
      if (over <= 0) break;
      if (await sleepOne(t)) over--;
    }
  }
  if (result.slept) {
    const { sleptTotal = 0 } = await chrome.storage.local.get('sleptTotal');
    await chrome.storage.local.set({ sleptTotal: sleptTotal + result.slept });
  }
  return result;
}
