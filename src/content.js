// Se ejecuta en cada página. Todo lo pesado ocurre en el proceso de fondo.
(() => {
  // --- Texto sin enviar (lo consulta memory.js antes de dormir la pestaña) ---
  let touched = [];
  addEventListener('input', e => {
    if (!e.isTrusted) return;
    const el = e.composedPath()[0];
    if (!(el instanceof Element) || touched.some(r => r.deref() === el)) return;
    touched.push(new WeakRef(el));
  }, { capture: true, passive: true });
  addEventListener('submit', e => {
    // Tras enviar un formulario, sus campos ya no cuentan. Si la página cancela el envío, siguen contando.
    setTimeout(() => {
      if (e.defaultPrevented) return;
      touched = touched.filter(r => r.deref()?.form !== e.target);
    });
  });
  const pending = el => {
    if (!el?.isConnected) return false;
    if (el.type === 'search' || el.closest('[role=search]')) return false;
    if (el.isContentEditable) return el.textContent.trim() !== '';
    if (el.type === 'checkbox' || el.type === 'radio') return el.checked !== el.defaultChecked;
    if (el.tagName === 'SELECT') return true;
    return 'value' in el && el.value !== '' && el.value !== el.defaultValue;
  };
  globalThis.__ligeroUnsaved = () => touched.some(r => pending(r.deref()));

  // --- Filtros con procedimiento -------------------------------------------
  const matcher = arg => {
    const m = /^\/(.+)\/([imsu]*)$/.exec(arg);
    if (!m) return t => t.includes(arg);
    const re = new RegExp(m[1], m[2]);
    return t => re.test(t);
  };
  const compile = json => {
    const steps = JSON.parse(json).map(([op, arg]) => {
      if (op === 'has-text') return [op, matcher(arg)];
      if (op === 'matches-path') {
        const not = arg.startsWith('~'), test = matcher(not ? arg.slice(1) : arg);
        return [op, t => test(t) !== not];
      }
      if (op === 'remove-attr' || op === 'remove-class') return [op, matcher(arg)];
      return [op, arg];
    });
    return () => {
      let nodes = null;
      for (const [op, arg] of steps) {
        if (op === 'matches-path') { if (!arg(location.pathname + location.search)) return; continue; }
        if (op === 'css') {
          if (!nodes) nodes = [...document.querySelectorAll(arg)];
          else if (/^\s*[>+~\s]/.test(arg)) nodes = nodes.flatMap(n => [...(n.parentElement ?? n).querySelectorAll(`:scope > :nth-child(${[...n.parentElement?.children ?? []].indexOf(n) + 1})${arg}`)]);
          else nodes = nodes.filter(n => n.matches(`*${arg}`));
        } else if (op === 'has-text') nodes = nodes.filter(n => arg(n.textContent));
        else if (op === 'min-text-length') nodes = nodes.filter(n => n.textContent.length >= +arg);
        else if (op === 'upward') {
          nodes = nodes.map(n => {
            if (!/^\d+$/.test(arg)) return n.parentElement?.closest(arg);
            let p = n;
            for (let i = +arg; p && i--;) p = p.parentElement;
            return p;
          }).filter(Boolean);
        } else if (op === 'remove') { nodes.forEach(n => n.remove()); return; }
        else if (op === 'style') {
          for (const n of nodes) for (const d of arg.split(';')) {
            const [, k, v, imp] = /^\s*([\w-]+)\s*:\s*(.+?)\s*(!important)?\s*$/.exec(d) ?? [];
            if (k && n.style.getPropertyValue(k) !== v) n.style.setProperty(k, v, imp ? 'important' : '');
          }
          return;
        } else if (op === 'remove-attr') { nodes.forEach(n => n.getAttributeNames().filter(arg).forEach(a => n.removeAttribute(a))); return; }
        else if (op === 'remove-class') { nodes.forEach(n => [...n.classList].filter(arg).forEach(c => n.classList.remove(c))); return; }
        if (!nodes.length) return;
      }
      nodes?.forEach(n => {
        if (n !== document.documentElement && n !== document.body && n.style.getPropertyPriority('display') !== 'important') n.style.setProperty('display', 'none', 'important');
      });
    };
  };

  // --- Búsqueda de clases e ids --------------------------------------------
  const seen = new Set();
  let dirty = new Set();   // subárboles nuevos
  let changed = new Set(); // elementos a los que solo les cambió la clase o el id
  const collect = (roots, single) => {
    const fresh = [];
    const token = t => { if (!seen.has(t)) { seen.add(t); fresh.push(t); } };
    const visit = el => {
      if (el.id) token('#' + el.id);
      for (const c of el.classList) token('.' + c);
    };
    single.forEach(visit);
    for (const r of roots) {
      if (!(r instanceof Element)) continue;
      visit(r);
      for (const el of r.querySelectorAll('[class],[id]')) visit(el);
    }
    // En páginas que generan clases sin fin, el registro no debe crecer sin límite.
    if (seen.size > 20_000) seen.clear();
    return fresh;
  };

  const send = msg => chrome.runtime.sendMessage(msg).catch(() => null); // la extensión pudo actualizarse
  const start = async () => {
    const cfg = await send({ type: 'init' });
    if (!cfg || cfg.off) return;
    const rules = [];
    for (const p of cfg.procedural) { try { rules.push(compile(p)); } catch {} }
    if (!cfg.generic && !rules.length) return;
    const flush = () => {
      const roots = dirty, single = changed;
      dirty = new Set();
      changed = new Set();
      if (cfg.generic) {
        const list = collect(roots, single);
        if (list.length) send({ type: 'tokens', list });
      }
      for (const run of rules) { try { run(); } catch {} }
    };
    let timer = 0;
    const later = ms => { timer ||= setTimeout(() => { timer = 0; flush(); }, ms); };
    new MutationObserver(list => {
      for (const m of list) {
        if (m.type === 'attributes') changed.add(m.target);
        else for (const n of m.addedNodes) if (n.nodeType === 1) dirty.add(n);
      }
      if (dirty.size || changed.size) later(document.readyState === 'loading' ? 50 : 250);
    }).observe(document, { childList: true, subtree: true, ...(cfg.generic ? { attributes: true, attributeFilter: ['class', 'id'] } : {}) });
    if (document.documentElement) { dirty.add(document.documentElement); flush(); }
  };
  start();
})();
