// The figure boxes laid out exactly as the JD writes its formula (Dec 2026, user: "copy the formula from the Measurement column
// and grey out what they fill"), e.g. Score = min(100%, ((( [ ____ ] ÷ [ ____ ] ) × 100) ÷ 85%)) — with a box for each part of a
// sum: ( [ ____ ] − [ ____ ] − [ ____ ] ) ÷ [ ____ ] × 100. The server sends each measure's layout (lib/formula.js layout).
// The boxes a person types in carry data-p; hidden inputs data-f="numerator" / "denominator" hold the sum they make
// ("(720)-(2)", worked out by public/arith.js here and on the server) and data-f="parts" what was typed in each box, so the
// pages read and save them exactly like the two plain boxes. Used by public/app.js and public/own.html.
(function () {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const F = ['numerator', 'denominator'];
  const partsOf = v => { try { const p = v && v.parts; return !p ? null : typeof p === 'string' ? JSON.parse(p) : p; } catch { return null; } };
  const count = (m, f) => m.layout.filter(x => x.f === f && !x.op).length;
  const shown = x => x == null || x === '' ? '' : String(x);
  // the layout can show this figure: nothing saved yet, its boxes were saved, or each side is a single box
  const can = (m, v = {}) => !!(m && Array.isArray(m.layout) && m.layout.length) && (!!partsOf(v) || v.numerator == null || v.numerator === ''
    || (count(m, 'numerator') === 1 && count(m, 'denominator') === 1));
  // |A − B| in the JD: the size of the difference, whatever its sign
  const absOf = m => { const i = m.layout.findIndex(x => x.f === 'numerator' && !x.op), t = i > 0 && m.layout[i - 1].t; return !!t && /\|\s*\(?\s*$/.test(t); };
  // the sum one side's boxes make, as text the server works out: "(720)-(2)"; '' while a box is still empty
  function sumOf(m, f, vals, abs) {
    const bits = []; let i = 0;
    for (const x of m.layout) if (x.f === f) { if (x.op) bits.push(x.op === '+' ? '+' : '-'); else { const t = String(vals[i++] ?? '').trim(); if (t === '') return ''; bits.push(`(${t})`); } }
    const s = bits.join(''); return abs ? `ABS(${s})` : s;
  }
  function render(m, v = {}, o = {}) {
    if (!can(m, v)) return null;
    const p = partsOf(v) || {}, at = { numerator: 0, denominator: 0 }, vals = { numerator: [], denominator: [] }, abs = absOf(m);
    const body = m.layout.map(x => {
      if (x.t != null) return `<span class="fx-op fx-t">${esc(x.t)}</span>`;
      if (x.op) return `<span class="fx-op" data-of="${x.f}">${x.op}</span>`;
      const i = at[x.f]++, val = p[x.f] ? shown(p[x.f][i]) : count(m, x.f) === 1 ? shown(v[x.f]) : '';
      vals[x.f].push(val);
      return `<label class="fx-box"><input data-p="${x.f}" data-w="${esc(String(x.w).toLowerCase())}" type="text" autocomplete="off" spellcheck="false" placeholder="______" title="A number, or a sum such as 45/50*100" aria-label="${esc(o.lbl ? `${o.lbl}: ` : '')}${esc(x.w)}" value="${esc(val)}"${o.extra || ''}><span class="fx-sum" aria-live="polite"></span><span class="fx-w" title="${esc(x.w)}">${esc(x.w)}</span></label>`;
    }).join('');
    const any = F.some(f => vals[f].some(t => t !== ''));
    const hid = F.map(f => `<input type="hidden" data-f="${f}" value="${esc(sumOf(m, f, vals[f], abs && f === 'numerator'))}">`).join('')
      + `<input type="hidden" data-f="parts" value="${any ? esc(JSON.stringify(vals)) : ''}">`;
    return `<div class="fx fx-jd" data-lay="${esc(JSON.stringify(m.layout))}"${abs ? ' data-abs="1"' : ''}>${body}${hid}</div>`;
  }
  // after a box is typed in: the same words elsewhere in the formula get the same figure, then the hidden sums are made again
  function compose(fx, from) {
    const m = { layout: JSON.parse(fx.dataset.lay) };
    if (from) fx.querySelectorAll('input[data-p]').forEach(i => { if (i !== from && i.dataset.w === from.dataset.w) i.value = from.value; });
    const vals = { numerator: [], denominator: [] };
    fx.querySelectorAll('input[data-p]').forEach(i => vals[i.dataset.p].push(i.value));
    const set = (f, val) => { const h = fx.querySelector(`input[type="hidden"][data-f="${f}"]`); if (h && h.value !== val) { h.value = val; h.dispatchEvent(new Event('input', { bubbles: true })); } };
    F.forEach(f => set(f, sumOf(m, f, vals[f], f === 'numerator' && !!fx.dataset.abs)));
    set('parts', F.some(f => vals[f].some(t => t.trim() !== '')) ? JSON.stringify(vals) : '');
  }
  // the hidden values were put back (a redraw keeping what was typed, or Cancel): the boxes show them again
  function fill(root) {
    (root || document).querySelectorAll('.fx-jd').forEach(fx => {
      const h = fx.querySelector('input[type="hidden"][data-f="parts"]'); let p = null; try { p = h && h.value ? JSON.parse(h.value) : null; } catch { /* */ }
      const at = { numerator: 0, denominator: 0 };
      fx.querySelectorAll('input[data-p]').forEach(i => { const f = i.dataset.p; i.value = p && p[f] ? shown(p[f][at[f]]) : ''; at[f]++; });
    });
  }
  // a saved figure written out in the JD's layout, the figures in bold
  function text(m, v, n1 = x => x) {
    if (!can(m, v) || v.numerator == null) return null;
    const p = partsOf(v) || {}, at = { numerator: 0, denominator: 0 };
    return m.layout.map(x => {
      if (x.t != null) return `<span class="muted">${esc(x.t)}</span>`;
      if (x.op) return ` <span class="muted">${x.op}</span> `;
      const i = at[x.f]++, raw = p[x.f] ? p[x.f][i] : count(m, x.f) === 1 ? v[x.f] : '';
      const num = window.Arith ? Arith.evaluate(String(raw ?? '')) : Number(raw);
      return `<b title="${esc(x.w)}">${esc(Number.isFinite(num) ? n1(num) : shown(raw))}</b>`;
    }).join(' ');
  }
  document.addEventListener('input', e => { const i = e.target; if (i && i.matches && i.matches('.fx-jd input[data-p]')) compose(i.closest('.fx-jd'), i); });
  window.FxLayout = { can, render, compose, fill, text };
})();
