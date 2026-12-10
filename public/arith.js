// A figure typed as a sum instead of a number (Dec 2026): "45/50*100", "=45/50", "(120-8)/120 × 100", "1,234", "=SUM(3,4,5)".
// Worked out here, the same in the browser (figures page, own figures form) and on the server (lib/month.js, lib/own.js,
// lib/figures.js for an Excel sheet whose cells hold formulas). Only arithmetic: numbers, + − × ÷ ^ %, brackets, and
// SUM, AVERAGE, MIN, MAX, ROUND, ABS, COUNT. Never eval: anything else is "not a number".
(function (root) {
  const FN = {
    SUM: a => a.reduce((x, y) => x + y, 0),
    AVERAGE: a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN,
    AVG: a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN,
    MEAN: a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN,
    MIN: a => a.length ? Math.min(...a) : NaN,
    MAX: a => a.length ? Math.max(...a) : NaN,
    COUNT: a => a.length,
    ABS: a => Math.abs(a[0]),
    ROUND: a => { const p = Math.pow(10, a[1] || 0); return Math.round(a[0] * p) / p; },
  };
  // the text as people type it: "=" first (from Excel), × ÷ x for times and divide, the long minus, thousands commas
  function tidy(s) {
    let t = String(s == null ? '' : s).trim().replace(/^=+/, '').replace(/[×✕]/g, '*').replace(/÷/g, '/').replace(/[−–—]/g, '-')
      .replace(/(\d|\))\s*[xX]\s*(?=[\d(])/g, '$1*');
    // a comma between digits with three after it is a thousands comma — unless it is inside a function's brackets (SUM(1,234))
    if (!/[A-Za-z]\s*\(/.test(t)) t = t.replace(/(\d),(?=\d{3}(?!\d))/g, '$1');
    return t;
  }
  // [{ t: 'n', v } | { t: 'op', v } | { t: 'fn', v } | { t: 'ref', v }]
  function tokens(s) {
    const out = []; let i = 0;
    while (i < s.length) {
      const ch = s[i];
      if (/\s/.test(ch)) { i++; continue; }
      let m = s.slice(i).match(/^(\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?/);
      if (m) { out.push({ t: 'n', v: parseFloat(m[0]) }); i += m[0].length; continue; }
      m = s.slice(i).match(/^(?:'[^']+'|[A-Za-z_][\w.]*)?!?\$?[A-Za-z]{1,3}\$?\d+(?::\$?[A-Za-z]{1,3}\$?\d+)?/);
      if (m && /\d/.test(m[0]) && !/^[A-Za-z]+\s*\(/.test(s.slice(i))) { out.push({ t: 'ref', v: m[0] }); i += m[0].length; continue; }
      m = s.slice(i).match(/^[A-Za-z]+(?=\s*\()/);
      if (m) { out.push({ t: 'fn', v: m[0].toUpperCase() }); i += m[0].length; continue; }
      if ('+-*/^()%,;'.includes(ch)) { out.push({ t: 'op', v: ch === ';' ? ',' : ch }); i++; continue; }
      throw new Error(`"${ch}" can't be worked out`);
    }
    return out;
  }
  // evaluate(text, ref): a number, or NaN. ref(name) gives a cell's value (a number, or a list for a range) — Excel sheets only.
  function evaluate(text, ref) {
    const s = tidy(text);
    if (s === '') return null;
    let tk; try { tk = tokens(s); } catch { return NaN; }
    let i = 0;
    const peek = () => tk[i], next = () => tk[i++], is = v => tk[i] && tk[i].t === 'op' && tk[i].v === v;
    const flat = x => Array.isArray(x) ? x : [x];
    function expr() { let v = term(); while (is('+') || is('-')) { const o = next().v, w = term(); v = o === '+' ? v + w : v - w; } return v; }
    function term() { let v = unary(); while (is('*') || is('/')) { const o = next().v, w = unary(); v = o === '*' ? v * w : v / w; } return v; }
    function unary() { if (is('-')) { next(); return -unary(); } if (is('+')) { next(); return unary(); } return power(); }
    function power() { const v = post(); if (is('^')) { next(); return Math.pow(v, unary()); } return v; }
    function post() { let v = prim(); while (is('%')) { next(); v = v / 100; } return v; }
    function prim() {
      const x = next();
      if (!x) throw 0;
      if (x.t === 'n') return x.v;
      if (x.t === 'op' && x.v === '(') { const v = expr(); if (!is(')')) throw 0; next(); return v; }
      if (x.t === 'ref') { if (!ref) throw 0; const v = ref(x.v); if (Array.isArray(v)) { if (v.length !== 1) throw 0; return v[0]; } if (typeof v !== 'number' || !Number.isFinite(v)) throw 0; return v; }
      if (x.t === 'fn') {
        const f = FN[x.v]; if (!f || !is('(')) throw 0; next();
        const args = [];
        if (!is(')')) for (;;) {
          if (peek() && peek().t === 'ref' && ref) { const save = i, r = next(); if (is(',') || is(')')) { args.push(...flat(ref(r.v)).filter(n => typeof n === 'number' && Number.isFinite(n))); } else { i = save; args.push(expr()); } }
          else args.push(expr());
          if (is(',')) { next(); continue; }
          break;
        }
        if (!is(')')) throw 0; next();
        return f(args);
      }
      throw 0;
    }
    try {
      // "95%" on its own is the figure 95 written with its unit, not 0.95
      if (tk.length === 2 && tk[0].t === 'n' && tk[1].t === 'op' && tk[1].v === '%') return tk[0].v;
      const v = expr();
      return i === tk.length && Number.isFinite(v) ? v : NaN;
    } catch { return NaN; }
  }
  // was it typed as a sum (so the screen shows what it came to)?
  const isSum = text => { const s = tidy(text); return s !== '' && !/^[-+]?(\d+(\.\d*)?|\.\d+)%?$/.test(s); };
  const api = { evaluate, isSum, tidy };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Arith = api;
})(typeof window !== 'undefined' ? window : globalThis);
