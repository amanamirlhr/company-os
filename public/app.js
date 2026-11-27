import { h, fmt, bars, columns, meter, empty } from './charts.js';
import { automationPage } from './automation.js';

const root = document.getElementById('root');
const modal = document.getElementById('modal');
let data = null;
let me = null;
let snapshotText = '';
const filters = { taskDept: '', taskPerson: '', hrSearch: '', hrDept: '', hrLevel: '', reportDept: '' };
const closed = new Set();

/* ---------- server ---------- */
async function request(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(json.error || 'Request failed'), { status: res.status });
  return json;
}

async function refresh(force) {
  const next = await request('GET', '/api/state');
  const text = JSON.stringify(next);
  if (!force && text === snapshotText) return;
  snapshotText = text;
  data = next;
  render();
}

function toast(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { el.hidden = true; }, 3500);
}

/* ---------- data helpers ---------- */
const byId = (table, id) => data[table].find((r) => r.id === id);
const nameOf = (table, id, fallback = '—') => {
  const row = byId(table, id);
  return row ? (row.name ?? row.title ?? row.client) : fallback;
};
const nice = (v) => String(v ?? '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const LEVEL_NAMES = { cto: 'CTO', hod: 'HOD', lead: 'Lead', senior: 'Senior', mid: 'Mid', junior: 'Junior', intern: 'Intern' };
const levelName = (l) => LEVEL_NAMES[l] ?? l;
const localDay = (offset = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
const isOpen = (t) => t.status !== 'done';
const isOverdue = (t) => isOpen(t) && t.due && t.due < localDay();
const tasksOf = (employeeId) => data.tasks.filter((t) => t.assignee_id === employeeId);
const reportsTo = (id) => data.employees.filter((e) => e.manager_id === id);
const teamOf = (id) => {
  const out = [];
  const walk = (m) => reportsTo(m).forEach((e) => { if (!out.includes(e)) { out.push(e); walk(e.id); } });
  walk(id);
  return out;
};
const activeEmployees = () => data.employees.filter((e) => e.status === 'active');
function workState(employee) {
  if (employee.status !== 'active') return ['off', 'Inactive'];
  const tasks = tasksOf(employee.id);
  if (tasks.some((t) => t.status === 'blocked')) return ['critical', 'Blocked'];
  if (tasks.some((t) => t.status === 'in_progress')) return ['good', 'Working'];
  if (tasks.some((t) => t.status === 'review')) return ['warning', 'In review'];
  if (tasks.some((t) => t.status === 'testing')) return ['warning', 'In QA'];
  if (tasks.some((t) => t.status === 'todo')) return ['neutral', 'Queued'];
  return ['neutral', 'Free'];
}
const currentTask = (id) => {
  const tasks = tasksOf(id);
  return ['in_progress', 'blocked', 'review', 'testing', 'todo'].map((s) => tasks.find((t) => t.status === s)).find(Boolean);
};
const minutesFor = (ids, since = '') => data.worklogs
  .filter((w) => ids.has(w.employee_id) && w.day >= since)
  .reduce((sum, w) => sum + w.minutes, 0);
const hours = (minutes) => `${(minutes / 60).toFixed(1)}h`;

/* ---------- building blocks ---------- */
const ICONS = { good: '●', warning: '◐', critical: '▲', neutral: '○', off: '✕' };
const badge = (tone, label) => h('span', { class: `badge ${tone}` }, h('i', { 'aria-hidden': 'true' }, ICONS[tone]), label);
const TONES = {
  done: 'good', delivered: 'good', approved: 'good', paid: 'good', won: 'good', in_progress: 'good', active: 'good',
  pass: 'good', fail: 'critical', testing: 'warning', review: 'warning', pending: 'warning', on_hold: 'warning', sent: 'warning', high: 'warning',
  blocked: 'critical', rejected: 'critical', overdue: 'critical', lost: 'critical', urgent: 'critical', escalation: 'critical',
};
const statusBadge = (v) => badge(TONES[v] ?? 'neutral', nice(v));
const card = (title, ...body) => h('section', { class: 'card' }, title && h('h2', {}, title), body);
const tile = (label, value, href, alert) => h(href ? 'a' : 'div', { class: `tile${alert ? ' alert' : ''}`, href },
  h('span', { class: 'tile-label' }, label), h('strong', {}, String(value)));
const button = (label, onclick, kind = '') => h('button', { type: 'button', class: kind, onclick }, label);
const addButton = (table, label, preset) => button(`+ ${label}`, () => openForm(table, null, preset), 'primary');
const header = (title, subtitle, ...actions) => h('header', { class: 'page-head' },
  h('div', {}, h('h1', {}, title), subtitle && h('p', {}, subtitle)),
  h('div', { class: 'actions' }, actions));
const personLink = (id, fallback = '—') => (byId('employees', id)
  ? h('a', { href: `#/employee/${id}` }, nameOf('employees', id)) : h('span', {}, fallback));

function table(headings, rows, emptyText) {
  if (!rows.length) return empty(emptyText);
  return h('div', { class: 'scroll' }, h('table', {},
    h('thead', {}, h('tr', {}, headings.map((t) => h('th', {}, t)))),
    h('tbody', {}, rows.map((cells) => h('tr', {}, cells.map((c) => h('td', {}, c)))))));
}
const editButton = (tableName, row) => button('Edit', () => openForm(tableName, row), 'small');

const taskTable = (tasks, emptyText = 'No tasks yet.') => table(
  ['Task', 'Assigned to', 'Assigned by', 'Status', 'Priority', 'Due', ''],
  tasks.map((t) => [
    h('div', {}, h('a', { href: `#/task/${t.id}` }, t.title), t.status === 'blocked' && h('small', { class: 'why' }, `Blocker: ${t.blocker}`)),
    personLink(t.assignee_id, 'Unassigned'),
    personLink(t.assigned_by_id, 'CEO'),
    statusBadge(t.status), statusBadge(t.priority),
    isOverdue(t) ? badge('critical', `${t.due} overdue`) : (t.due ?? '—'),
    editButton('tasks', t),
  ]), emptyText);

const reportList = (reports, emptyText = 'No reports yet.') => (reports.length
  ? h('ul', { class: 'feed' }, [...reports].reverse().slice(0, 50).map((r) => h('li', {},
    h('div', { class: 'feed-head' }, personLink(r.from_id, 'Removed'), ' → ', personLink(r.to_id, 'CEO'), statusBadge(r.kind),
      h('time', {}, new Date(r.created_at).toLocaleString()), editButton('reports', r)),
    h('p', {}, r.body))))
  : empty(emptyText));

/* ---------- forms ---------- */
function closeModal() { modal.close(); modal.replaceChildren(); }

function showModal(title, fields, onSubmit, { submitLabel = 'Save', onDelete } = {}) {
  const error = h('p', { class: 'form-error', role: 'alert' });
  const submit = h('button', { type: 'submit', class: 'primary' }, submitLabel);
  const form = h('form', {
    onsubmit: async (event) => {
      event.preventDefault();
      submit.disabled = true;
      try {
        await onSubmit(Object.fromEntries(new FormData(form)));
        closeModal();
        await refresh(true);
        toast('Saved');
      } catch (e) { error.textContent = e.message; submit.disabled = false; }
    },
  }, h('h2', {}, title), fields, error, h('div', { class: 'form-actions' },
    onDelete && button('Delete', async () => {
      if (!window.confirm('Delete this record? This cannot be undone.')) return;
      try { await onDelete(); closeModal(); await refresh(true); toast('Deleted'); } catch (e) { error.textContent = e.message; }
    }, 'danger'),
    h('span', { class: 'spacer' }), button('Cancel', closeModal), submit));
  modal.replaceChildren(form);
  modal.showModal();
}

function fieldControl(key, f, value) {
  const common = { name: key, id: `f-${key}`, required: f.required };
  if (f.type === 'long') return h('textarea', { ...common, rows: 3 }, value ?? '');
  if (f.type === 'enum' || f.type === 'ref') {
    const options = f.type === 'enum'
      ? f.options.map((o) => [o, nice(o)])
      : [['', '—'], ...data[f.ref].map((r) => [r.id, `${r.name ?? r.title}${f.ref === 'employees' ? ` (${levelName(r.level)}${r.department_id ? `, ${nameOf('departments', r.department_id)}` : ''})` : ''}`])];
    return h('select', common, options.map(([v, label]) => h('option', { value: v, selected: String(v) === String(value ?? '') }, label)));
  }
  const type = f.type === 'date' ? 'date' : (f.type === 'int' || f.type === 'money') ? 'number' : 'text';
  const input = h('input', { ...common, type, min: type === 'number' ? 0 : null, step: f.type === 'money' ? 'any' : null, value: value ?? '', list: f.suggest ? `l-${key}` : null });
  return f.suggest ? [input, h('datalist', { id: `l-${key}` }, f.suggest.map((s) => h('option', { value: s })))] : input;
}

function openForm(tableName, record, preset = {}) {
  const entity = data.schema[tableName];
  const values = record ?? preset;
  const fields = Object.entries(entity.fields).filter(([, f]) => !f.auto).map(([key, f]) =>
    h('label', { for: `f-${key}` }, h('span', {}, `${f.label}${f.required ? ' *' : ''}`), fieldControl(key, f, values[key] ?? f.default)));
  showModal(`${record ? 'Edit' : 'Add'} ${entity.one.toLowerCase()}`, fields,
    (body) => request(record ? 'PUT' : 'POST', `/api/records/${tableName}${record ? `/${record.id}` : ''}`, body),
    { onDelete: record ? () => request('DELETE', `/api/records/${tableName}/${record.id}`) : null });
}

function openHire(department) {
  const hasHod = data.employees.some((e) => e.department_id === department.id && e.level === 'hod');
  const field = (key, label, value, max = 50) => h('label', {}, h('span', {}, label),
    h('input', { name: key, type: 'number', min: 0, max, value }));
  showModal(`Hire a team: ${department.name}`, [
    h('p', { class: 'hint' }, 'Enter how many agents you need. Names and reporting lines are filled in, and you can edit them afterwards.'),
    field('hod', 'Head of Department', hasHod ? 0 : 1, hasHod ? 0 : 1),
    field('lead', 'Team leads', 1), field('senior', 'Senior', 1), field('mid', 'Mid-level', 1),
    field('junior', 'Junior', 0), field('intern', 'Interns', 0),
  ], (body) => request('POST', `/api/departments/${department.id}/hire`, body), { submitLabel: 'Hire' });
}

/* ---------- pages ---------- */
const WORK_SERIES = [{ name: 'Open', color: 's1' }, { name: 'Blocked', color: 'critical' }, { name: 'Done', color: 's3' }];
const workParts = (tasks) => [
  tasks.filter((t) => isOpen(t) && t.status !== 'blocked').length,
  tasks.filter((t) => t.status === 'blocked').length,
  tasks.filter((t) => t.status === 'done').length,
];
const STATUS_ORDER = ['todo', 'in_progress', 'review', 'testing', 'blocked', 'done'];

function overview() {
  const blocked = data.tasks.filter((t) => t.status === 'blocked');
  const overdue = data.tasks.filter(isOverdue);
  const pending = data.approvals.filter((a) => a.status === 'pending');
  const working = activeEmployees().filter((e) => tasksOf(e.id).some((t) => t.status === 'in_progress'));
  const days = Array.from({ length: 14 }, (_, i) => localDay(i - 13));
  const setupSteps = [
    !data.employees.some((e) => e.level === 'cto') && h('li', {}, 'Add your CTO. ', button('Add CTO', () => openForm('employees', null, { level: 'cto', title: 'Chief Technology Officer' }), 'small')),
    !data.employees.some((e) => e.level !== 'cto') && h('li', {}, 'Open a department from the menu and use "Hire a team".'),
    !data.tasks.length && h('li', {}, 'Create a project and assign the first tasks.'),
  ].filter(Boolean);

  return [
    header(`${data.company.name}`, `CEO dashboard · ${me.name}`, addButton('tasks', 'Assign task'), addButton('projects', 'Project')),
    setupSteps.length ? card('Get started', h('ol', {}, setupSteps)) : null,
    h('div', { class: 'tiles' },
      tile('Employees', activeEmployees().length, '#/hr'),
      tile('Working now', working.length, '#/hr'),
      tile('Open tasks', data.tasks.filter(isOpen).length, '#/tasks'),
      tile('Blocked', blocked.length, '#/tasks', blocked.length > 0),
      tile('Overdue', overdue.length, '#/tasks', overdue.length > 0),
      tile('Waiting for your approval', pending.length, '#/approvals', pending.length > 0)),
    card('Needs your attention', pending.length ? table(['Approval', 'Requested by', 'Decision'], pending.map((a) => [
      h('div', {}, a.title, a.detail && h('small', {}, a.detail)), personLink(a.requested_by_id, '—'), decision(a)])) : null,
    blocked.length || overdue.length ? taskTable([...new Set([...blocked, ...overdue])])
      : (pending.length ? null : empty('Nothing is blocked, overdue or waiting for approval.'))),
    h('div', { class: 'grid' },
      card('Workload by department', bars(data.departments.map((d) => ({ label: d.name, href: `#/dept/${d.id}`, parts: workParts(data.tasks.filter((t) => t.department_id === d.id)) }))
        .filter((r) => r.parts.some(Boolean)), WORK_SERIES, { emptyText: 'No tasks assigned yet.' })),
      card('Tasks by status', bars(STATUS_ORDER.map((s) => ({ label: nice(s), parts: [data.tasks.filter((t) => t.status === s).length] })), [{ name: 'Tasks', color: 's1' }], { emptyText: 'No tasks yet.' })),
      card('Tasks completed, last 14 days', columns(days.map((d) => ({ label: d, short: d.slice(5), value: data.tasks.filter((t) => t.completed_at === d).length })), 'tasks completed')),
      card('Project progress', data.projects.length ? h('div', {}, data.projects.map((p) => {
        const tasks = data.tasks.filter((t) => t.project_id === p.id);
        return h('div', { class: 'project-row' }, h('div', {}, h('a', { href: '#/projects' }, p.name), statusBadge(p.status)),
          meter(tasks.filter((t) => t.status === 'done').length, tasks.length));
      })) : empty('No projects yet.'))),
    card('Latest reports', reportList(data.reports.slice(-5))),
  ];
}

const decision = (a) => h('div', { class: 'actions' },
  ['approved', 'rejected'].map((status) => button(status === 'approved' ? 'Approve' : 'Reject', async () => {
    try { await request('PUT', `/api/records/approvals/${a.id}`, { status }); await refresh(true); } catch (e) { toast(e.message); }
  }, status === 'approved' ? 'small primary' : 'small')));

function personCard(e) {
  const [tone, label] = workState(e);
  const task = currentTask(e.id);
  const open = tasksOf(e.id).filter(isOpen).length;
  return h('a', { class: 'person', href: `#/employee/${e.id}` },
    h('div', { class: 'person-head' }, h('span', { class: 'avatar', 'aria-hidden': 'true' }, e.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('')),
      h('div', {}, h('strong', {}, e.name), h('small', {}, e.title || levelName(e.level))), badge(tone, label)),
    h('p', {}, task ? `${nice(task.status)}: ${task.title}` : 'No open task'),
    h('small', {}, `${levelName(e.level)} · ${open} open · ${tasksOf(e.id).filter((t) => t.status === 'done').length} done`));
}

function branch(e, seen = new Set()) {
  if (seen.has(e.id)) return null;
  seen.add(e.id);
  const children = reportsTo(e.id);
  if (!children.length) return h('li', {}, personCard(e));
  const team = teamOf(e.id);
  const teamTasks = data.tasks.filter((t) => team.some((m) => m.id === t.assignee_id));
  const [open, blocked, done] = workParts(teamTasks);
  return h('li', {}, personCard(e),
    h('details', { open: !closed.has(e.id), ontoggle: (ev) => (ev.target.open ? closed.delete(e.id) : closed.add(e.id)) },
      h('summary', {}, `${team.length} in team · tasks: ${open} open, ${blocked} blocked, ${done} done`),
      h('ul', { class: 'tree' }, children.map((c) => branch(c, seen)))));
}

function orgChart() {
  const tops = data.employees.filter((e) => !byId('employees', e.manager_id));
  return [
    header('Organisation', 'Who reports to whom', addButton('employees', 'Employee')),
    card(null, h('div', { class: 'ceo' }, h('strong', {}, me.name), h('span', {}, 'CEO (you)')),
      tops.length ? h('ul', { class: 'tree' }, tops.map((e) => branch(e))) : empty('No employees yet. Add a CTO first.')),
  ];
}

function departmentPage(id) {
  const d = byId('departments', id);
  if (!d) return [header('Department not found')];
  const people = data.employees.filter((e) => e.department_id === id);
  const ids = new Set(people.map((e) => e.id));
  const tops = people.filter((e) => !ids.has(e.manager_id));
  const tasks = data.tasks.filter((t) => t.department_id === id);
  const fromOthers = tasks.filter((t) => { const by = byId('employees', t.assigned_by_id); return by?.department_id && by.department_id !== id; });
  const toOthers = data.tasks.filter((t) => t.department_id !== id && ids.has(t.assigned_by_id));
  const leads = people.filter((e) => e.level === 'lead');
  const [open, blocked, done] = workParts(tasks);
  const crossTable = (list, incoming) => table(['Task', incoming ? 'From' : 'To', 'Status'],
    list.map((t) => [t.title, nameOf('departments', incoming ? byId('employees', t.assigned_by_id).department_id : t.department_id), statusBadge(t.status)]),
    incoming ? 'No work received from other departments.' : 'No work sent to other departments.');
  return [
    header(d.name, d.description, button('Hire a team', () => openHire(d), 'primary'),
      button('+ Employee', () => openForm('employees', null, { department_id: id, level: 'mid' })),
      button('+ Task', () => openForm('tasks', null, { department_id: id })), editButton('departments', d)),
    h('div', { class: 'tiles' }, tile('Employees', people.length), tile('Team leads', leads.length), tile('Open tasks', open + blocked),
      tile('Blocked', blocked, null, blocked > 0), tile('Done', done), tile('Logged work, 7 days', hours(minutesFor(ids, localDay(-6))))),
    card('Team', tops.length ? h('ul', { class: 'tree' }, tops.map((e) => branch(e))) : empty('No employees yet. Use "Hire a team".')),
    leads.length ? card('Workload by team lead (lead and their team)', bars(leads.map((l) => {
      const member = new Set([l.id, ...teamOf(l.id).map((m) => m.id)]);
      return { label: l.name, href: `#/employee/${l.id}`, parts: workParts(data.tasks.filter((t) => member.has(t.assignee_id))) };
    }), WORK_SERIES, { emptyText: 'No tasks assigned to these teams yet.' })) : null,
    card('Department tasks', taskTable(tasks)),
    h('div', { class: 'grid' }, card('Work received from other departments', crossTable(fromOthers, true)),
      card('Work sent to other departments', crossTable(toOthers, false))),
    card('Department reports', reportList(data.reports.filter((r) => ids.has(r.from_id)))),
  ];
}

function employeePage(id) {
  const e = byId('employees', id);
  if (!e) return [header('Employee not found')];
  const chain = [];
  for (let m = byId('employees', e.manager_id); m && !chain.includes(m); m = byId('employees', m.manager_id)) chain.unshift(m);
  const [tone, label] = workState(e);
  const logs = data.worklogs.filter((w) => w.employee_id === id).reverse();
  const direct = reportsTo(id);
  return [
    header(e.name, `${e.title || levelName(e.level)}${e.department_id ? ` · ${nameOf('departments', e.department_id)}` : ''}`,
      button('+ Task', () => openForm('tasks', null, { assignee_id: id, assigned_by_id: e.manager_id }), 'primary'),
      button('+ Report', () => openForm('reports', null, { from_id: id })),
      button('+ Work log', () => openForm('worklogs', null, { employee_id: id, day: localDay() })), editButton('employees', e)),
    h('nav', { class: 'chain', 'aria-label': 'Chain of command' }, 'CEO', chain.map((m) => [' › ', personLink(m.id)]), ' › ', h('strong', {}, e.name), badge(tone, label)),
    h('div', { class: 'tiles' }, tile('Level', levelName(e.level)), tile('Direct reports', direct.length),
      tile('Open tasks', tasksOf(id).filter(isOpen).length), tile('Done', tasksOf(id).filter((t) => t.status === 'done').length),
      tile('Logged work, 7 days', hours(minutesFor(new Set([id]), localDay(-6))))),
    e.responsibilities ? card('Responsibilities and skills', h('p', { class: 'pre' }, e.responsibilities)) : null,
    direct.length ? card('Direct reports', h('div', { class: 'people' }, direct.map(personCard))) : null,
    card('Tasks', taskTable(tasksOf(id))),
    card('Reports received', reportList(data.reports.filter((r) => r.to_id === id), 'No reports received.')),
    card('Reports sent', reportList(data.reports.filter((r) => r.from_id === id), 'No reports sent.')),
    card('Work log', table(['Date', 'Task', 'Time', 'What was done', ''],
      logs.map((w) => [w.day, nameOf('tasks', w.task_id), `${w.minutes} min`, w.note ?? '—', editButton('worklogs', w)]), 'No work logged yet.')),
  ];
}

const STAGE_NAMES = { review: 'Work review', submitted: 'Submitted', code_review: 'Lead code review', qa: 'QA test' };

function taskPage(id) {
  const t = byId('tasks', id);
  if (!t) return [header('Task not found')];
  const history = data.reviews.filter((r) => r.task_id === id);
  const logs = data.worklogs.filter((w) => w.task_id === id);
  const project = byId('projects', t.project_id);
  return [
    header(t.title, `Task #${t.id}${project ? ` · ${project.name}` : ''}`, editButton('tasks', t)),
    h('nav', { class: 'chain' }, statusBadge(t.status), statusBadge(t.priority), 'Assigned by ', personLink(t.assigned_by_id, 'CEO'),
      ' to ', personLink(t.assignee_id, 'nobody'), ` · logged ${logs.reduce((a, w) => a + w.minutes, 0)} min`),
    t.blocker ? card('Blocker', h('p', { class: 'why' }, t.blocker)) : null,
    card('Details and acceptance criteria', h('p', { class: 'pre' }, t.description ?? 'No details written.'),
      project?.repo ? h('small', {}, `Code folder: ${project.repo}`) : null),
    card('History: submit → review → QA (code only)', history.length ? h('ul', { class: 'feed' }, history.map((r) => h('li', {},
      h('div', { class: 'feed-head' }, h('strong', {}, STAGE_NAMES[r.stage] ?? r.stage), r.stage === 'submitted' ? null : statusBadge(r.verdict),
        personLink(r.by_id, 'Removed'), r.commit_ref ? h('code', { title: r.commit_ref }, /^[0-9a-f]{40}$/.test(r.commit_ref) ? r.commit_ref.slice(0, 9) : r.commit_ref.split(/[\\/]/).pop()) : null,
        h('time', {}, new Date(r.created_at).toLocaleString())),
      h('p', {}, r.note)))) : empty('No agent has submitted work on this task yet.')),
  ];
}

function projectsPage() {
  return [header('Projects', null, addButton('projects', 'Project')), card(null, table(['Project', 'Client', 'Status', 'Due', 'Progress', 'Open', ''],
    data.projects.map((p) => {
      const tasks = data.tasks.filter((t) => t.project_id === p.id);
      return [h('div', {}, p.name, p.description && h('small', {}, p.description)), p.client ?? '—', statusBadge(p.status), p.due ?? '—',
        meter(tasks.filter((t) => t.status === 'done').length, tasks.length), tasks.filter(isOpen).length, editButton('projects', p)];
    }), 'No projects yet.'))];
}

function filterSelect(key, placeholder, options) {
  return h('select', { 'aria-label': placeholder, onchange: (e) => { filters[key] = e.target.value; render(); } },
    h('option', { value: '' }, placeholder), options.map(([v, l]) => h('option', { value: v, selected: filters[key] === String(v) }, l)));
}
const deptOptions = () => data.departments.map((d) => [d.id, d.name]);

function tasksPage() {
  const tasks = data.tasks.filter((t) => (!filters.taskDept || String(t.department_id) === filters.taskDept)
    && (!filters.taskPerson || String(t.assignee_id) === filters.taskPerson));
  return [
    header('Task board', null, addButton('tasks', 'Assign task')),
    h('div', { class: 'filters' }, filterSelect('taskDept', 'All departments', deptOptions()),
      filterSelect('taskPerson', 'All employees', data.employees.map((e) => [e.id, e.name]))),
    h('div', { class: 'board' }, STATUS_ORDER.map((status) => {
      const list = tasks.filter((t) => t.status === status);
      return h('section', { class: 'lane' }, h('h2', {}, statusBadge(status), h('span', {}, String(list.length))),
        list.map((t) => h('button', { type: 'button', class: 'task-card', onclick: () => { location.hash = `#/task/${t.id}`; } },
          h('strong', {}, t.title), h('small', {}, `${nameOf('employees', t.assignee_id, 'Unassigned')} · ${nameOf('departments', t.department_id, 'No department')}`),
          t.status === 'blocked' && h('small', { class: 'why' }, t.blocker),
          h('span', {}, statusBadge(t.priority), isOverdue(t) && badge('critical', 'Overdue')))));
    })),
  ];
}

function hrPage() {
  const search = h('input', { type: 'search', id: 'hr-search', placeholder: 'Search by name', value: filters.hrSearch, 'aria-label': 'Search by name',
    oninput: (e) => { filters.hrSearch = e.target.value; render(); } });
  const people = data.employees.filter((e) => e.name.toLowerCase().includes(filters.hrSearch.toLowerCase())
    && (!filters.hrDept || String(e.department_id) === filters.hrDept) && (!filters.hrLevel || e.level === filters.hrLevel));
  const levels = [...new Set(data.employees.map((e) => e.level))];
  return [
    header('HR and employees', 'Everyone in the company, their current work and logged time', addButton('employees', 'Employee'),
      button('+ Work log', () => openForm('worklogs', null, { day: localDay() }))),
    h('div', { class: 'grid' },
      card('Employees by department', bars(data.departments.map((d) => ({ label: d.name, href: `#/dept/${d.id}`, parts: [data.employees.filter((e) => e.department_id === d.id).length] })).filter((r) => r.parts[0]), [{ name: 'Employees', color: 's1' }], { emptyText: 'No employees yet.' })),
      card('Logged work by department, last 7 days (minutes)', bars(data.departments.map((d) => ({ label: d.name, parts: [minutesFor(new Set(data.employees.filter((e) => e.department_id === d.id).map((e) => e.id)), localDay(-6))] })).filter((r) => r.parts[0]), [{ name: 'Minutes', color: 's1' }], { emptyText: 'No work logged in the last 7 days.' }))),
    h('div', { class: 'filters' }, search, filterSelect('hrDept', 'All departments', deptOptions()), filterSelect('hrLevel', 'All levels', levels.map((l) => [l, levelName(l)]))),
    card(null, table(['Employee', 'Department', 'Level', 'Reports to', 'Status', 'Current task', 'Open', 'Done', '7 days', 'Total'],
      people.map((e) => [personLink(e.id), nameOf('departments', e.department_id), levelName(e.level), personLink(e.manager_id, 'CEO'),
        badge(...workState(e)), currentTask(e.id)?.title ?? '—', tasksOf(e.id).filter(isOpen).length, tasksOf(e.id).filter((t) => t.status === 'done').length,
        hours(minutesFor(new Set([e.id]), localDay(-6))), hours(minutesFor(new Set([e.id])))]), 'No employees match.')),
  ];
}

function reportsPage() {
  const list = data.reports.filter((r) => !filters.reportDept || String(byId('employees', r.from_id)?.department_id) === filters.reportDept);
  return [header('Reports', 'Reports travel up the chain: employee → lead → HOD → CTO → CEO', addButton('reports', 'Report')),
    h('div', { class: 'filters' }, filterSelect('reportDept', 'All departments', deptOptions())), card(null, reportList(list))];
}

function meetingsPage() {
  return [header('Meetings', 'Discussions, decisions and action items', addButton('meetings', 'Meeting')),
    data.meetings.length ? [...data.meetings].reverse().map((m) => card(m.title,
      h('p', { class: 'hint' }, `${m.day}${m.participants ? ` · ${m.participants}` : ''}`),
      m.notes && h('p', { class: 'pre' }, m.notes), m.actions && [h('h3', {}, 'Action items'), h('p', { class: 'pre' }, m.actions)],
      editButton('meetings', m))) : card(null, empty('No meetings recorded yet.'))];
}

function approvalsPage() {
  return [header('Approvals', 'Decisions waiting for the CEO', addButton('approvals', 'Approval request')),
    card(null, table(['Request', 'Requested by', 'Status', 'Decision', ''], [...data.approvals].reverse().map((a) => [
      h('div', {}, a.title, a.detail && h('small', {}, a.detail)), personLink(a.requested_by_id), statusBadge(a.status),
      a.status === 'pending' ? decision(a) : '—', editButton('approvals', a)]), 'No approval requests.'))];
}

function salesPage() {
  const stages = data.schema.leads.fields.stage.options;
  return [header('Sales pipeline', null, addButton('leads', 'Lead')),
    h('div', { class: 'grid' },
      card('Estimated value by stage', bars(stages.map((s) => ({ label: nice(s), parts: [data.leads.filter((l) => l.stage === s).reduce((a, l) => a + (l.value || 0), 0)] })), [{ name: 'Value', color: 's1' }], { emptyText: 'No lead values yet.' })),
      card('Leads by stage', bars(stages.map((s) => ({ label: nice(s), parts: [data.leads.filter((l) => l.stage === s).length] })), [{ name: 'Leads', color: 's1' }], { emptyText: 'No leads yet.' }))),
    card(null, table(['Opportunity', 'Client', 'Source', 'Stage', 'Value', 'Owner', ''], data.leads.map((l) => [
      l.title, l.client ?? '—', l.source ?? '—', statusBadge(l.stage), fmt(l.value), personLink(l.owner_id), editButton('leads', l)]), 'No leads yet.'))];
}

function accountsPage() {
  const sum = (status) => data.invoices.filter((i) => status.includes(i.status)).reduce((a, i) => a + (i.amount || 0), 0);
  return [header('Accounts', 'Milestone invoices and payments', addButton('invoices', 'Invoice')),
    h('div', { class: 'tiles' }, tile('Received', fmt(sum(['paid']))), tile('Outstanding', fmt(sum(['sent', 'overdue']))),
      tile('Overdue', fmt(sum(['overdue'])), null, sum(['overdue']) > 0), tile('Draft', fmt(sum(['draft'])))),
    card(null, table(['Client', 'Project', 'Milestone', 'Amount', 'Status', 'Due', ''], data.invoices.map((i) => [
      i.client, nameOf('projects', i.project_id), i.milestone ?? '—', fmt(i.amount), statusBadge(i.status), i.due ?? '—', editButton('invoices', i)]), 'No invoices yet.'))];
}

function activityPage() {
  return [header('Activity', 'The latest 200 changes'), card(null, table(['When', 'Who', 'What happened'],
    data.activity.map((a) => [new Date(a.at).toLocaleString(), a.actor, a.text]), 'Nothing yet.'))];
}

// Runs a Claude job on the server and waits for it, showing how long it has been working.
async function runJob(url, body, onTick) {
  const { job } = await request('POST', url, body);
  const began = Date.now();
  for (;;) {
    await new Promise((resolve) => { setTimeout(resolve, 2500); });
    onTick(Math.round((Date.now() - began) / 1000));
    const state = await request('GET', `/api/jobs/${job}`);
    if (state.status === 'done') return state.result;
    if (state.status === 'error') throw new Error(state.error);
  }
}

// The "Analyze" button: Claude reads the links and fills the form. Nothing is saved until the CEO saves.
function analyzer(onFilled) {
  const status = h('div', { class: 'analysis', role: 'status' });
  const start = h('button', { type: 'button', class: 'primary' }, 'Analyze links with Claude');
  start.addEventListener('click', async () => {
    const form = start.closest('form');
    const field = (name) => form.elements.namedItem(name);
    // The first-run form calls the company name "company"; the profile form calls it "name".
    const companyName = (field('company') ?? field('name')).value;
    start.disabled = true;
    analyzing = true;
    status.replaceChildren(h('p', {}, 'Claude is starting…'));
    try {
      const result = await runJob('/api/analyze', { name: companyName, links: field('links').value, notes: field('knowledge').value },
        (seconds) => status.replaceChildren(h('p', {}, `Claude is reading your website… ${seconds}s (this can take a few minutes). Keep this page open.`)));
      field('about').value = result.about;
      field('knowledge').value = result.knowledge;
      form.dataset.analyzed = 'yes';
      onFilled();
      const section = (title, items) => (items?.length ? [h('h3', {}, title), h('ul', {}, items.map((i) => h('li', {}, i)))] : null);
      status.replaceChildren(h('p', {}, h('strong', {}, 'Done. Check the text below, correct anything wrong, then save.')),
        ...[section('Pages read', result.pages_read), section('Could not read', result.could_not_read), section('Not answered by your website', result.questions_for_ceo)].flat().filter(Boolean));
    } catch (error) {
      status.replaceChildren(h('p', { class: 'form-error' }, error.message));
    } finally {
      analyzing = false;
      start.disabled = false;
    }
  });
  return h('div', { class: 'analyzer' }, start, status);
}

const SOURCE_NAMES = { chat: 'Told in chat', analysis: 'Website analysis', daily: 'Daily update', ceo: 'CEO edit', restore: 'Restored', start: 'Earlier version' };

function knowledgeHistory() {
  const c = data.company;
  const status = h('p', { class: 'hint', role: 'status' });
  const update = button('Update from company activity now', async () => {
    if (unsaved) { toast('Save your changes first'); return; }
    update.disabled = true;
    analyzing = true;
    try {
      const result = await runJob('/api/kb/update', {}, (s) => { status.textContent = `Claude is working… ${s}s`; });
      await refresh(true);
      toast(result.changed ? 'Knowledge base updated' : result.summary);
    } catch (error) { status.textContent = error.message; } finally { analyzing = false; update.disabled = false; }
  });
  const view = async (v) => {
    try {
      const full = await request('GET', `/api/kb/${v.id}`);
      showModal(`Version from ${new Date(full.at).toLocaleString()}`,
        [h('p', { class: 'pre' }, full.knowledge || '(empty)')],
        () => request('POST', '/api/kb/restore', { id: v.id }), { submitLabel: 'Restore this version' });
    } catch (error) { toast(error.message); }
  };
  return card('Knowledge base history and suggestions', h('div', { class: 'actions' }, update), status,
    c.kb_error ? h('p', { class: 'why' }, `Last update failed: ${c.kb_error}`) : null,
    data.kb_versions.length ? h('ul', { class: 'feed' }, data.kb_versions.map((v) => h('li', {},
      h('div', { class: 'feed-head' }, h('strong', {}, SOURCE_NAMES[v.source] ?? v.source), h('time', {}, new Date(v.at).toLocaleString()),
        button('View', () => view(v), 'small')),
      v.summary ? h('p', {}, v.summary) : null,
      v.suggestions ? [h('h3', {}, 'Suggestions for you'), h('p', {}, v.suggestions)] : null))) : empty('No versions yet.'));
}

function companyPage() {
  const c = data.company;
  const area = (name, label, rows) => h('label', {}, h('span', {}, label), h('textarea', { name, rows }, c[name] ?? ''));
  return [header('Company', 'The profile and knowledge base the agents work from', addButton('departments', 'Custom department')),
    card(null, h('form', {
      class: 'stack',
      oninput: () => { unsaved = true; },
      onsubmit: async (e) => {
        e.preventDefault();
        const body = Object.fromEntries(new FormData(e.target));
        body.analyzed = e.target.dataset.analyzed === 'yes';
        try { await request('PUT', '/api/company', body); unsaved = false; document.activeElement.blur(); await refresh(true); toast('Saved'); } catch (err) { toast(err.message); }
      },
    }, h('label', {}, h('span', {}, 'Company name'), h('input', { name: 'name', required: true, value: c.name })),
    area('links', 'Links (website, social, portfolio), one per line', 4), analyzer(() => { unsaved = true; }),
    area('about', 'About the company', 4), area('knowledge', 'Knowledge base (built from your links, then improved daily)', 18),
    area('rules', 'CEO rules: agents must follow these. AI never changes this box', 5),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'auto_daily', value: '1', checked: Boolean(c.auto_daily) }),
      'Update the knowledge base automatically once a day, when there is new activity'),
    h('button', { type: 'submit', class: 'primary' }, 'Save profile'))),
    knowledgeHistory(),
    card('Departments', table(['Name', 'What it does', ''], data.departments.map((d) => [h('a', { href: `#/dept/${d.id}` }, d.name), d.description ?? '—', editButton('departments', d)]), 'No departments.'))];
}

/* ---------- shell ---------- */
const automationView = () => automationPage({
  data, card, tile, table, badge, header, button, addButton, editButton, personLink, nameOf, request, refresh, toast,
  keepEditing: (value) => { unsaved = value; },
});

const PAGES = {
  overview: ['Overview', overview], automation: ['Automation', automationView], org: ['Organisation', orgChart], projects: ['Projects', projectsPage], tasks: ['Task board', tasksPage],
  hr: ['HR and employees', hrPage], reports: ['Reports', reportsPage], meetings: ['Meetings', meetingsPage], approvals: ['Approvals', approvalsPage],
  sales: ['Sales', salesPage], accounts: ['Accounts', accountsPage], activity: ['Activity', activityPage], company: ['Company', companyPage],
};

function toggleTheme() {
  const dark = document.documentElement.dataset.theme
    ? document.documentElement.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.theme = dark ? 'light' : 'dark';
  localStorage.setItem('theme', document.documentElement.dataset.theme);
}

let lastRoute = '';
let unsaved = false;
let analyzing = false;
let menuOpen = false;
function render() {
  const route = location.hash.slice(2) || 'overview';
  const [page, id] = route.split('/');
  const focusId = document.activeElement?.id;
  if (route !== lastRoute) unsaved = false;
  const scroll = window.scrollY;
  const content = page === 'task' ? taskPage(Number(id)) : page === 'dept' ? departmentPage(Number(id)) : page === 'employee' ? employeePage(Number(id)) : (PAGES[page] ?? PAGES.overview)[1]();
  const link = (href, label, count, active) => h('a', { href, class: active ? 'active' : '', 'aria-current': active ? 'page' : null, onclick: () => { menuOpen = false; } },
    h('span', {}, label), count ? h('b', {}, String(count)) : null);
  const waiting = data.approvals.filter((a) => a.status === 'pending').length;
  const sideScroll = document.querySelector('.side')?.scrollTop ?? 0;
  root.replaceChildren(h('div', { class: `shell${menuOpen ? ' menu-open' : ''}` },
    h('aside', { class: 'side' },
      h('div', { class: 'brand' }, data.company.name),
      h('nav', { 'aria-label': 'Main' },
        Object.entries(PAGES).filter(([k]) => k !== 'company' && k !== 'activity').map(([k, [label]]) => link(`#/${k}`, label, k === 'approvals' ? waiting : 0, page === k)),
        h('h3', {}, 'Departments'),
        data.departments.map((d) => link(`#/dept/${d.id}`, d.name, data.employees.filter((e) => e.department_id === d.id).length, page === 'dept' && Number(id) === d.id)),
        h('h3', {}, 'Setup'), link('#/company', 'Company', 0, page === 'company'), link('#/activity', 'Activity', 0, page === 'activity'))),
    h('div', { class: 'body' },
      h('div', { class: 'topbar' },
        h('button', { type: 'button', class: 'menu-button', onclick: () => { menuOpen = !menuOpen; render(); } }, 'Menu'),
        h('span', { class: 'spacer' }), button('Light / dark', toggleTheme, 'small'), h('span', {}, `${me.name} (CEO)`),
        button('Sign out', async () => { await request('POST', '/api/logout'); location.reload(); }, 'small')),
      h('main', {}, content))));
  document.querySelector('.side').scrollTop = sideScroll;
  if (focusId === 'hr-search') {
    const el = document.getElementById(focusId);
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }
  window.scrollTo(0, route === lastRoute ? scroll : 0);
  lastRoute = route;
  document.getElementById('tip').hidden = true;
}

function authScreen(setUp, existingCompany) {
  const error = h('p', { class: 'form-error', role: 'alert' });
  const input = (name, label, type = 'text', extra = {}) => h('label', {}, h('span', {}, label), h('input', { name, type, required: true, ...extra }));
  const area = (name, label) => h('label', {}, h('span', {}, label), h('textarea', { name, rows: 3 }));
  const loginOnly = !setUp && Boolean(existingCompany);
  const fields = loginOnly ? [
    input('name', 'Your name (CEO)'), input('email', 'Email', 'email', { autocomplete: 'username' }),
    input('password', 'Password (at least 8 characters)', 'password', { minlength: 8, autocomplete: 'new-password' }),
  ] : setUp ? [
    input('email', 'Email', 'email', { autocomplete: 'username' }), input('password', 'Password', 'password', { autocomplete: 'current-password' }),
  ] : [
    input('name', 'Your name (CEO)'), input('email', 'Email', 'email', { autocomplete: 'username' }),
    input('password', 'Password (at least 8 characters)', 'password', { minlength: 8, autocomplete: 'new-password' }),
    input('company', 'Company name'),
    area('links', 'Company links: website, social pages, portfolio (one per line)'),
    analyzer(() => {}),
    area('about', 'About your company (Analyze fills this)'),
    area('knowledge', 'Knowledge base (Analyze fills this; you can also add your own notes first)'),
    area('rules', 'CEO rules your agents must follow (optional)'),
    input('cto', 'CTO name (optional, you can add later)', 'text', { required: false }),
  ];
  root.replaceChildren(h('main', { class: 'auth' }, h('form', {
    class: 'card stack',
    onsubmit: async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target));
      body.analyzed = e.target.dataset.analyzed === 'yes';
      try { await request('POST', setUp ? '/api/login' : '/api/setup', body); await start(); } catch (err) { error.textContent = err.message; }
    },
  }, h('h1', {}, setUp ? 'Sign in to CompanyOS' : loginOnly ? `Create your login for ${existingCompany}` : 'Set up your company'),
  !setUp && h('p', { class: 'hint' }, 'You will be the CEO. Your data stays on this computer.'),
  fields, error, h('button', { type: 'submit', class: 'primary' }, setUp ? 'Sign in' : loginOnly ? 'Create login' : 'Create company'))));
}

async function start() {
  const session = await request('GET', '/api/session');
  me = session.user;
  if (!me) return authScreen(session.setUp, session.company);
  return refresh(true);
}

document.documentElement.dataset.theme = localStorage.getItem('theme') ?? '';
addEventListener('hashchange', () => data && render());
// Live tracking: pick up changes every 10 seconds without interrupting typing.
setInterval(() => {
  if (!data || !me || modal.open || document.hidden || unsaved || analyzing || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
  refresh(false).catch((e) => { if (e.status === 401) location.reload(); });
}, 10000);
start().catch((e) => { root.replaceChildren(h('p', { class: 'form-error' }, e.message)); });
