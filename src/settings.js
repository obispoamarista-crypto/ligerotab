// En estos sitios las imágenes y los vídeos son el contenido.
const MEDIA_SITES = ['youtube.com', 'vimeo.com', 'dailymotion.com', 'tiktok.com', 'twitch.tv', 'instagram.com', 'pinterest.com', 'pinterest.es',
  'flickr.com', 'unsplash.com', 'pexels.com', 'pixabay.com', 'freepik.com', 'freepik.es', 'shutterstock.com', 'istockphoto.com', 'gettyimages.com',
  'gettyimages.es', 'stock.adobe.com', 'depositphotos.com', 'dreamstime.com', '123rf.com', 'vecteezy.com', 'storyblocks.com', 'elements.envato.com',
  'videvo.net', 'coverr.co', 'mixkit.co', 'artgrid.io', 'pond5.com'];

export const DEFAULTS = {
  groups: { anuncios: true, privacidad: true, espanol: true, cookies: false },
  popups: true,
  max: false,  // ahorro máximo: sin imágenes, vídeos ni fuentes, y pestañas dormidas a los 2 minutos
  media: MEDIA_SITES, // sitios que conservan sus imágenes y vídeos en ahorro máximo
  paused: [],
  hidden: {},
  memory: { on: true, minutes: 1, limit: 1, pressure: true, pinned: true, audio: true, forms: true, never: [] },
};

export async function load() {
  const s = await chrome.storage.local.get(Object.keys(DEFAULTS));
  return {
    ...DEFAULTS, ...s,
    groups: { ...DEFAULTS.groups, ...s.groups },
    memory: { ...DEFAULTS.memory, ...s.memory },
  };
}

export const save = patch => chrome.storage.local.set(patch);

export function hostOf(url) {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u.hostname : '';
  } catch { return ''; }
}

/** Forma en que se guarda un sitio en las listas del usuario. */
export const siteOf = host => host.replace(/^www\./, '');

/** Acepta "https://www.ejemplo.com/x" o "ejemplo.com"; devuelve '' si no es un sitio. */
export function parseSite(text) {
  const t = text.trim().toLowerCase();
  if (!t || /\s/.test(t)) return '';
  const host = hostOf(t.includes('://') ? t : `https://${t}`);
  return /^(localhost|[a-z0-9-]+(\.[a-z0-9-]+)+)$/.test(host) ? siteOf(host) : '';
}
