// Small chart set built with plain DOM. Text is always set with textContent.
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

export const fmt = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });

function withTip(el, text) {
  const tip = () => document.getElementById('tip');
  const show = (x, y) => {
    const box = tip();
    box.textContent = text;
    box.hidden = false;
    box.style.left = `${Math.min(x + 12, window.innerWidth - box.offsetWidth - 8)}px`;
    box.style.top = `${y + 14}px`;
  };
  el.addEventListener('pointermove', (e) => show(e.clientX, e.clientY));
  el.addEventListener('pointerleave', () => { tip().hidden = true; });
  el.addEventListener('focus', () => { const r = el.getBoundingClientRect(); show(r.left, r.bottom); });
  el.addEventListener('blur', () => { tip().hidden = true; });
  el.setAttribute('tabindex', '0');
  el.setAttribute('aria-label', text);
  return el;
}

export const empty = (message) => h('p', { class: 'empty' }, message);

// Horizontal bars. rows: [{label, parts: [number], href}], series: [{name, color}]
export function bars(rows, series, { unit = '', emptyText = 'Nothing to show yet.' } = {}) {
  const total = (row) => row.parts.reduce((a, b) => a + b, 0);
  const max = Math.max(0, ...rows.map(total));
  if (!max) return empty(emptyText);
  const legend = series.length > 1
    ? h('div', { class: 'legend' }, series.map((s) => h('span', {}, h('i', { class: `swatch ${s.color}` }), s.name)))
    : null;
  const body = rows.map((row) => {
    const track = h('div', { class: 'track' });
    row.parts.forEach((value, i) => {
      if (!value) return;
      const part = h('div', { class: `part ${series[i].color}` });
      part.style.width = `${(value / max) * 100}%`;
      track.append(withTip(part, `${row.label} · ${series[i].name}: ${fmt(value)}${unit}`));
    });
    const breakdown = series.length > 1 ? row.parts.map((v, i) => `${fmt(v)} ${series[i].name.toLowerCase()}`).join(', ') : null;
    return h('div', { class: 'bar-row' },
      row.href ? h('a', { class: 'bar-label', href: row.href }, row.label) : h('span', { class: 'bar-label' }, row.label),
      track,
      h('span', { class: 'bar-value', title: breakdown }, `${fmt(total(row))}${unit}`));
  });
  const table = h('details', { class: 'table-view' }, h('summary', {}, 'Table view'),
    h('div', { class: 'scroll' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Item'), series.map((s) => h('th', { class: 'num' }, s.name)))),
      h('tbody', {}, rows.map((r) => h('tr', {}, h('td', {}, r.label), r.parts.map((v) => h('td', { class: 'num' }, fmt(v)))))))));
  return h('div', { class: 'chart' }, legend, body, table);
}

// Vertical columns for change over time. points: [{label, short, value}]
export function columns(points, noun) {
  const max = Math.max(0, ...points.map((p) => p.value));
  if (!max) return empty(`No ${noun} in this period.`);
  return h('div', { class: 'chart' },
    h('div', { class: 'columns-max' }, `Peak: ${fmt(max)}`),
    h('div', { class: 'columns' }, points.map((p) => {
      const column = h('div', { class: 'column' });
      column.style.height = `${(p.value / max) * 100}%`;
      return withTip(h('div', { class: 'column-slot' }, column), `${p.label}: ${fmt(p.value)} ${noun}`);
    })),
    h('div', { class: 'columns-axis' }, h('span', {}, points[0].short), h('span', {}, points.at(-1).short)));
}

export function meter(done, total) {
  const percent = total ? Math.round((done / total) * 100) : 0;
  const fill = h('div', { class: 'meter-fill' });
  fill.style.width = `${percent}%`;
  return h('div', { class: 'meter-wrap' }, withTip(h('div', { class: 'meter' }, fill), `${done} of ${total} tasks done`), h('span', {}, `${percent}%`));
}
