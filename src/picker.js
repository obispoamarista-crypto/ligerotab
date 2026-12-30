// Selector visual para ocultar un elemento de la página. Se inyecta solo cuando se pide.
(() => {
  if (globalThis.__ligeroPicker) return;
  globalThis.__ligeroPicker = true;
  const host = document.createElement('div');
  host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;pointer-events:none!important';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `<style>
    #box{position:fixed;border:2px solid #d9573b;background:#d9573b33;pointer-events:none;box-sizing:border-box}
    #bar{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);display:flex;gap:8px;align-items:center;max-width:calc(100vw - 24px);
      background:#14231f;color:#f2f6f4;font:14px/1.4 system-ui,sans-serif;padding:10px 12px;border-radius:10px;pointer-events:auto;box-shadow:0 6px 24px #0006}
    button{font:inherit;font-weight:600;border:0;border-radius:7px;padding:7px 12px;background:#2b4640;color:inherit;cursor:pointer;white-space:nowrap}
    button:focus-visible{outline:2px solid #fff}button:disabled{opacity:.45;cursor:default}
    #ok{background:#d9573b;color:#fff}
  </style><div id="box" hidden></div><div id="bar"><span id="msg">Haz clic en lo que quieras ocultar</span>
  <button id="up" disabled>Ampliar</button><button id="ok" disabled>Ocultar</button><button id="no">Cancelar</button></div>`;
  const $ = id => root.getElementById(id);
  let target = null, locked = false;

  const stable = s => /^[a-z][\w-]*$/i.test(s) && !/\d{4,}|[a-z]\d[a-z]\d/i.test(s);
  const selectorOf = el => {
    if (el.id && stable(el.id)) return `#${CSS.escape(el.id)}`;
    const classes = [...el.classList].filter(stable).slice(0, 4);
    const own = el.localName + classes.map(c => `.${CSS.escape(c)}`).join('');
    if (classes.length && document.querySelectorAll(own).length <= 20) return own;
    if (!el.parentElement || el.parentElement === document.body) {
      const i = [...(el.parentElement?.children ?? [])].filter(x => x.localName === el.localName).indexOf(el) + 1;
      return `body > ${el.localName}:nth-of-type(${i})`;
    }
    const i = [...el.parentElement.children].filter(x => x.localName === el.localName).indexOf(el) + 1;
    return `${selectorOf(el.parentElement)} > ${el.localName}:nth-of-type(${i})`;
  };
  const draw = () => {
    if (!target) return;
    const r = target.getBoundingClientRect();
    $('box').hidden = false;
    $('box').style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`;
    $('ok').disabled = !locked;
    $('up').disabled = !locked || !target.parentElement || target.parentElement === document.body;
    if (locked) {
      const n = document.querySelectorAll(selectorOf(target)).length;
      $('msg').textContent = n > 1 ? `Se ocultarán ${n} elementos parecidos` : 'Se ocultará este elemento';
    }
  };
  const usable = el => el && el !== host && el !== document.documentElement && el !== document.body;
  const move = e => { if (!locked) { const el = document.elementFromPoint(e.clientX, e.clientY); if (usable(el)) { target = el; draw(); } } };
  const click = e => {
    if (e.composedPath().includes(host)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (e.type === 'click' && usable(el)) { target = el; locked = true; draw(); }
  };
  const key = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); } };
  const blocked = ['pointerdown', 'mousedown', 'mouseup', 'pointerup', 'click'];
  const close = () => {
    removeEventListener('mousemove', move, true);
    blocked.forEach(t => removeEventListener(t, click, true));
    removeEventListener('keydown', key, true);
    removeEventListener('scroll', draw, true);
    host.remove();
    delete globalThis.__ligeroPicker;
  };
  addEventListener('mousemove', move, true);
  blocked.forEach(t => addEventListener(t, click, true));
  addEventListener('keydown', key, true);
  addEventListener('scroll', draw, true);
  $('up').onclick = () => { target = target.parentElement; draw(); };
  $('ok').onclick = () => { chrome.runtime.sendMessage({ type: 'hide', selector: selectorOf(target) }); close(); };
  $('no').onclick = close;
  document.documentElement.append(host);
})();
