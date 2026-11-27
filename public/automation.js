// The Automation page: when the company works, which models it uses, what it may spend,
// who is busy and who is free.
import { h, bars, empty } from './charts.js';

const MODELS = ['default', 'haiku', 'sonnet', 'opus', 'fable'];
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const money = (n) => `$${Number(n || 0).toFixed(2)}`;
const minutes = (r) => (r.finished_at ? Math.max(0, (Date.parse(r.finished_at) - Date.parse(r.started_at)) / 60000) : null);

export function automationPage(ui) {
  const { data, card, tile, table, badge, header, button, addButton, editButton, personLink, nameOf, request, refresh, toast, keepEditing } = ui;
  const a = data.automation;
  const s = a.settings;
  const send = async (url, payload, done = 'Saved') => {
    try { await request('POST', url, payload); keepEditing(false); document.activeElement?.blur(); await refresh(true); toast(done); } catch (error) { toast(error.message); }
  };
  const form = (kind, fields, label) => h('form', {
    class: 'stack', oninput: () => keepEditing(true),
    onsubmit: (event) => {
      event.preventDefault();
      const values = Object.fromEntries(new FormData(event.target));
      if (kind === 'schedule') values.days = new FormData(event.target).getAll('day').join(',');
      send('/api/automation', { kind, ...values });
    },
  }, fields, h('button', { type: 'submit', class: 'primary' }, label));
  const input = (name, label, value, type = 'text', extra = {}) => h('label', {}, h('span', {}, label), h('input', { name, type, value, ...extra }));
  const select = (name, label, options, value) => h('label', {}, h('span', {}, label),
    h('select', { name }, options.map(([v, text]) => h('option', { value: v, selected: String(v) === String(value) }, text))));
  const onOff = [['off', 'Off'], ['on', 'On']];

  const busy = a.agents.filter((x) => !x.free);
  const schedule = form('schedule', [
    select('enabled', 'Scheduled work', onOff, s.schedule.enabled ? 'on' : 'off'),
    select('always', 'Hours', [['off', 'Only the hours below'], ['on', '24 hours, every day']], s.schedule.always ? 'on' : 'off'),
    h('div', { class: 'row' }, input('from', 'From', s.schedule.from, 'time'), input('to', 'To', s.schedule.to, 'time')),
    h('div', { class: 'row', role: 'group', 'aria-label': 'Working days' }, DAY_NAMES.map((n, i) => h('label', { class: 'check' },
      h('input', { type: 'checkbox', name: 'day', value: i, checked: s.schedule.days.includes(i) }), n))),
  ], 'Save hours');

  const limits = form('budget', [
    input('daily', 'Most to spend in a day (USD)', s.budget.daily_usd, 'number', { min: 0, step: 'any' }),
    input('run', 'Most to spend on one agent run (USD)', s.budget.run_usd, 'number', { min: 0, step: 'any' }),
    input('runs', 'Most agent runs in a day', s.budget.daily_runs, 'number', { min: 0 }),
  ], 'Save limits');

  const options = form('options', [
    select('code', 'Agents may write and run code with nobody watching', onOff, s.allow_code ? 'on' : 'off'),
    h('p', { class: 'why' }, 'Turn this on only for code folders you trust and keep in git. Tests run code on this computer.'),
    select('parallel', 'Agents working at the same time', [[1, '1'], [2, '2'], [3, '3']], s.parallel),
  ], 'Save options');

  const modelForm = form('model', [
    select('scope', 'Choose a model for', [['default', 'The whole company'], ['role', 'One role'], ['department', 'One department'], ['employee', 'One employee']], 'default'),
    h('label', {}, h('span', {}, 'Which one (not needed for the whole company)'), h('select', { name: 'target' },
      h('option', { value: '' }, '—'),
      h('optgroup', { label: 'Roles' }, a.roles.map((r) => h('option', { value: r }, r))),
      h('optgroup', { label: 'Departments' }, data.departments.map((d) => h('option', { value: d.name }, d.name))),
      h('optgroup', { label: 'Employees' }, data.employees.map((e) => h('option', { value: e.id }, e.name))))),
    select('model', 'Model (default removes the choice)', MODELS.map((m) => [m, m]), 'default'),
  ], 'Save model');

  const chosen = [['Whole company', s.models.default],
    ...Object.entries(s.models.roles).map(([k, v]) => [`Role: ${k}`, v]),
    ...Object.entries(s.models.departments).map(([k, v]) => [`Department: ${k}`, v]),
    ...Object.entries(s.models.employees).map(([k, v]) => [`Employee: ${nameOf('employees', Number(k))}`, v])];

  const spentRows = Object.entries(a.spent.departments).map(([name, usd]) => ({ label: name, parts: [Math.round(usd * 100)] }));

  return [
    header('Automation', 'When the company works by itself, which models it uses and what it may spend',
      button('Start scheduler', () => send('/api/runner', { action: 'start' }, 'Scheduler started'), 'primary'),
      button('Run waiting work once', () => send('/api/runner', { action: 'once' }, 'Working')),
      button('Stop', () => send('/api/runner', { action: 'stop' }, 'Stopping after the current step'), 'danger')),
    h('div', { class: 'tiles' },
      tile('Scheduler', a.runner.running ? a.runner.status : 'Stopped'),
      tile('Hours', !s.schedule.enabled ? 'Off' : s.schedule.always ? '24 / 7' : `${s.schedule.from}–${s.schedule.to}`),
      tile('Busy agents', busy.length), tile('Free agents', a.agents.length - busy.length),
      tile('Spent today', money(a.spent.usd), null, Boolean(a.limit)), tile('Runs today', `${a.spent.runs} / ${s.budget.daily_runs}`)),
    a.limit ? card(null, h('p', { class: 'why' }, a.limit)) : null,
    s.paused_until && Date.parse(s.paused_until) > Date.now() ? card(null, h('p', { class: 'why' }, `Paused until ${new Date(s.paused_until).toLocaleString()} (usage limit or sign-in problem)`)) : null,
    a.waiting.length ? card('Waiting for you', h('ul', {}, a.waiting.map((w) => h('li', {}, w)))) : null,
    h('div', { class: 'grid' }, card('Working hours', schedule), card('Spending limits', limits)),
    h('div', { class: 'grid' }, card('Models', modelForm, table(['Applies to', 'Model'], chosen, '')), card('Options', options)),
    card('Who is busy and who is free', table(['Employee', 'Department', 'Model', 'Now', 'Open tasks'], a.agents.map((x) => [
      personLink(x.id), x.department ?? '—', x.model,
      x.free ? badge('neutral', 'Free') : badge('good', `${x.doing}${x.task_id ? ` #${x.task_id}` : ''}`), x.open_tasks]), 'No employees yet.')),
    h('div', { class: 'grid' },
      card('Spent today by department (US cents)', bars(spentRows, [{ name: 'Cents', color: 's1' }], { emptyText: 'Nothing spent today.' })),
      card('Orders for the company', addButton('orders', 'Give an order'), table(['Order', 'Status', 'CTO reply', ''], [...data.orders].reverse().map((o) => [
        o.text, badge(o.status === 'planned' ? 'good' : o.status === 'queued' ? 'warning' : 'neutral', o.status.replace('_', ' ')), o.result ?? '—', editButton('orders', o)]), 'No orders yet.'))),
    card('Routines: work that repeats', addButton('routines', 'Routine'), table(['Routine', 'Who', 'How often', 'Active', 'Last created', ''], data.routines.map((r) => [
      r.title, personLink(r.assignee_id), r.every, r.active, r.last_day ?? 'never', editButton('routines', r)]), 'No routines yet.')),
    card('Questions between employees', table(['From', 'To', 'Question', 'Answer'], [...data.messages].reverse().slice(0, 30).map((m) => [
      personLink(m.from_id), personLink(m.to_id), m.body, m.answer ?? badge('warning', 'Waiting')]), 'No questions yet.')),
    card('Agent runs', a.runs.length ? table(['Started', 'Employee', 'Step', 'Task', 'Model', 'Result', 'Time', 'Cost', 'What happened'], a.runs.map((r) => [
      new Date(r.started_at).toLocaleString(), personLink(r.employee_id), r.step,
      r.task_id ? h('a', { href: `#/task/${r.task_id}` }, `#${r.task_id}`) : '—', r.model ?? 'default',
      badge(r.status === 'ok' ? 'good' : r.status === 'running' ? 'warning' : 'critical', r.status),
      minutes(r) === null ? '…' : `${minutes(r).toFixed(1)} min`, `$${Number(r.cost_usd || 0).toFixed(3)}`,
      r.summary ? h('details', {}, h('summary', {}, 'Show'), h('p', { class: 'pre' }, r.summary)) : '—']), '') : empty('No agent has run yet.'),
    h('small', {}, 'Cost is what Claude Code reports for each run. On a Claude subscription it is an estimate of usage, not a bill.')),
  ];
}
