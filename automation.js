'use strict';
// Settings and decisions for running the company by itself: working hours, models, spending limits,
// and what should happen next. No AI is used here, so these rules are exact and testable.
const { InputError, today } = require('./store');
const { createWorkflow } = require('./workflow');

const ROLES = ['cto', 'department-head', 'team-lead', 'developer', 'qa-engineer', 'specialist', 'reviewer'];
const DEFAULTS = {
  schedule: { enabled: false, always: false, days: [1, 2, 3, 4, 5, 6], from: '09:00', to: '18:00' },
  models: { default: 'default', roles: {}, departments: {}, employees: {} },
  budget: { daily_usd: 5, run_usd: 1, daily_runs: 40, departments: {}, employees: {} },
  allow_code: false,
  parallel: 1,
  paused_until: null,
};
const MODEL = /^(default|haiku|sonnet|opus|fable|claude-[a-z0-9.-]{3,60})$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const copy = (v) => JSON.parse(JSON.stringify(v));

// Working hours may cross midnight (22:00 to 06:00). `days` are the days the shift starts on.
function inWindow(schedule, date = new Date()) {
  if (!schedule.enabled) return false;
  if (schedule.always) return true;
  const now = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  const day = date.getDay();
  const { from, to, days } = schedule;
  if (from < to) return days.includes(day) && now >= from && now < to;
  return (days.includes(day) && now >= from) || (days.includes((day + 6) % 7) && now < to);
}

const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString(); };

function createAutomation(db, store) {
  const flow = createWorkflow(db, store);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const one = (sql, ...args) => db.prepare(sql).get(...args);

  function settings() {
    const out = copy(DEFAULTS);
    for (const row of all('SELECT key, value FROM settings')) {
      if (!Object.hasOwn(out, row.key)) continue;
      const value = JSON.parse(row.value);
      out[row.key] = value && typeof value === 'object' && !Array.isArray(value) ? { ...out[row.key], ...value } : value;
    }
    return out;
  }
  const put = (key, value) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, JSON.stringify(value));

  function setSchedule(o, actor = 'CEO') {
    const next = { ...settings().schedule };
    const flag = (v) => ['yes', 'true', 'on', true, '1'].includes(v);
    if (o.enabled !== undefined) next.enabled = flag(o.enabled);
    if (o.always !== undefined) next.always = flag(o.always);
    if (o.from !== undefined) next.from = o.from;
    if (o.to !== undefined) next.to = o.to;
    if (o.days !== undefined) next.days = [...new Set(String(o.days).split(',').filter((x) => x.trim() !== '').map(Number))].sort();
    if (!TIME.test(next.from) || !TIME.test(next.to) || next.from === next.to) throw new InputError('Times must be HH:MM (24 hour) and different. For round the clock use always');
    if (!next.days.length || next.days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw new InputError('Days are numbers: 0 Sunday to 6 Saturday');
    put('schedule', next);
    store.log(actor, `Schedule: ${!next.enabled ? 'off' : next.always ? '24 hours, every day' : `${next.from} to ${next.to}, days ${next.days.join(',')}`}`);
    return next;
  }

  const departmentRow = (name) => {
    const row = one('SELECT * FROM departments WHERE lower(name) = lower(?)', String(name ?? ''));
    if (!row) throw new InputError(`Department not found: ${name}`, 404);
    return row;
  };

  // scope: default | role | department | employee
  function setModel({ scope, target, model }, actor = 'CEO') {
    if (!MODEL.test(String(model ?? ''))) throw new InputError('Model must be default, haiku, sonnet, opus, fable or a full claude- model name');
    const models = settings().models;
    if (scope === 'default') models.default = model;
    else {
      let key;
      if (scope === 'role') {
        if (!ROLES.includes(target)) throw new InputError(`Role must be one of: ${ROLES.join(', ')}`);
        key = target;
      } else if (scope === 'department') key = departmentRow(target).name;
      else if (scope === 'employee') key = String(flow.person(target).id);
      else throw new InputError('Scope must be default, role, department or employee');
      const group = `${scope}s`;
      if (model === 'default') delete models[group][key];
      else models[group][key] = model;
    }
    put('models', models);
    store.log(actor, `Model for ${scope}${target ? ` ${target}` : ''}: ${model}`);
    return models;
  }

  const departmentOf = (e) => (e.department_id ? store.get('departments', e.department_id)?.name : null);

  // The most specific choice wins: employee, then department, then role, then the company default.
  function modelFor(employee, role) {
    const m = settings().models;
    return m.employees[employee.id] ?? m.departments[departmentOf(employee)] ?? m.roles[role] ?? m.default;
  }

  function setBudget(o, actor = 'CEO') {
    const budget = settings().budget;
    const amount = (v, what, max) => {
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0 || n > max) throw new InputError(`${what} must be between 0 and ${max}`);
      return n;
    };
    if (o.daily !== undefined) budget.daily_usd = amount(o.daily, 'Daily budget', 10000);
    if (o.run !== undefined) budget.run_usd = amount(o.run, 'Budget per run', 1000);
    if (o.runs !== undefined) budget.daily_runs = Math.floor(amount(o.runs, 'Runs per day', 2000));
    for (const [option, group] of [['department', 'departments'], ['employee', 'employees']]) {
      if (o[option] === undefined) continue;
      const key = option === 'department' ? departmentRow(o[option]).name : String(flow.person(o[option]).id);
      if (o.limit === 'none') delete budget[group][key];
      else budget[group][key] = amount(o.limit, 'Limit', 10000);
    }
    put('budget', budget);
    store.log(actor, 'Spending limits changed');
    return budget;
  }

  function setOption(o, actor = 'CEO') {
    if (o.code !== undefined) {
      const on = ['on', 'yes', 'true', true].includes(o.code);
      put('allow_code', on);
      store.log(actor, `Agents may ${on ? '' : 'not '}write and run code unattended`);
    }
    if (o.parallel !== undefined) {
      const n = Number(o.parallel);
      if (![1, 2, 3].includes(n)) throw new InputError('Parallel agents must be 1, 2 or 3');
      put('parallel', n);
    }
    return settings();
  }
  const pause = (until) => put('paused_until', until);

  // Spending is the cost Claude Code reports for each run, counted from local midnight.
  function spent() {
    const rows = all(`SELECT r.cost_usd, r.employee_id, d.name AS department FROM runs r LEFT JOIN employees e ON e.id = r.employee_id
      LEFT JOIN departments d ON d.id = e.department_id WHERE r.started_at >= ?`, startOfToday());
    const total = { usd: 0, runs: rows.length, departments: {}, employees: {} };
    for (const r of rows) {
      total.usd += r.cost_usd ?? 0;
      if (r.department) total.departments[r.department] = (total.departments[r.department] ?? 0) + (r.cost_usd ?? 0);
      total.employees[r.employee_id] = (total.employees[r.employee_id] ?? 0) + (r.cost_usd ?? 0);
    }
    return total;
  }

  function limitReached(employee) {
    const { budget } = settings();
    const used = spent();
    if (used.runs >= budget.daily_runs) return 'Daily run limit reached';
    if (used.usd >= budget.daily_usd) return 'Daily budget reached';
    if (!employee) return null;
    const department = departmentOf(employee);
    if (budget.departments[department] !== undefined && (used.departments[department] ?? 0) >= budget.departments[department]) return `${department} budget reached`;
    if (budget.employees[employee.id] !== undefined && (used.employees[employee.id] ?? 0) >= budget.employees[employee.id]) return `${employee.name} budget reached`;
    return null;
  }

  const active = (id) => one("SELECT * FROM employees WHERE id = ? AND status = 'active'", id ?? 0);

  // Work that waited for another department continues once that department finishes.
  function release() {
    const ready = all(`SELECT t.id, t.waiting_on FROM tasks t JOIN tasks w ON w.id = t.waiting_on WHERE t.status = 'blocked' AND w.status = 'done'`);
    for (const t of ready) {
      store.save('tasks', { status: 'todo', blocker: null }, 'Scheduler', t.id);
      db.prepare('UPDATE tasks SET waiting_on = NULL WHERE id = ?').run(t.id);
    }
    return ready.length;
  }

  // Repeating duties become tasks when due. An unfinished one is never duplicated.
  function runRoutines(date = new Date()) {
    let created = 0;
    const day = today();
    for (const r of all("SELECT * FROM routines WHERE active = 'on'")) {
      if (r.last_day) {
        const age = Math.round((Date.parse(day) - Date.parse(r.last_day)) / 864e5);
        if (age < (r.every === 'weekly' ? 7 : 1)) continue;
      }
      if (r.every === 'weekdays' && [0, 6].includes(date.getDay())) continue;
      const owner = active(r.assignee_id);
      if (!owner || one("SELECT 1 FROM tasks WHERE routine_id = ? AND status != 'done'", r.id)) continue;
      const task = store.save('tasks', { title: `${r.title} (${day})`, description: r.details, assignee_id: owner.id, status: 'todo' }, 'Scheduler');
      db.prepare('UPDATE tasks SET routine_id = ? WHERE id = ?').run(r.id, task.id);
      db.prepare('UPDATE routines SET last_day = ? WHERE id = ?').run(day, r.id);
      created++;
    }
    return created;
  }

  // Everything that could be done now, most urgent first. Also says what only the CEO can unstick.
  function plan() {
    const { allow_code: allowCode } = settings();
    const jobs = [];
    const waiting = [];
    const job = (step, role, employee, extra = {}) => jobs.push({ step, role, employee, ...extra });

    for (const m of all('SELECT * FROM messages WHERE answer IS NULL ORDER BY id')) {
      const to = active(m.to_id);
      if (to) job('answer', roleOf(to), to, { message: m });
    }
    const cto = one("SELECT * FROM employees WHERE level = 'cto' AND status = 'active'");
    for (const order of all("SELECT * FROM orders WHERE status = 'queued' ORDER BY id")) {
      if (cto) job('plan', 'cto', cto, { order });
      else waiting.push('An order is waiting but there is no CTO');
    }

    const rank = { urgent: 0, high: 1, medium: 2, low: 3 };
    const order = { review: 0, testing: 1, todo: 2 };
    const open = all("SELECT * FROM tasks WHERE status IN ('todo','review','testing')")
      .sort((a, b) => order[a.status] - order[b.status] || (rank[a.priority] ?? 2) - (rank[b.priority] ?? 2) || a.id - b.id);

    for (const t of open) {
      const author = active(t.assignee_id);
      if (!author) { waiting.push(`Task #${t.id} has no active assignee`); continue; }
      const code = flow.writesCode(author);
      if (code && !allowCode) { waiting.push(`Task #${t.id} is code. Unattended coding is off`); continue; }
      const repo = t.project_id ? store.get('projects', t.project_id)?.repo : null;
      if (code && !repo) { waiting.push(`Task #${t.id} is code but its project has no code folder`); continue; }
      const extra = { task: t, repo: code ? repo : null };

      if (t.status === 'review') {
        let boss = null;
        for (let m = author.manager_id, hops = 0; m && !boss && hops < 10; hops++) {
          boss = active(m) ?? null;
          if (!boss) m = store.get('employees', m)?.manager_id;
        }
        if (boss) job('review', code ? 'team-lead' : 'reviewer', boss, extra);
        else waiting.push(`Task #${t.id} needs your review: ${author.name} reports only to the CEO`);
      } else if (t.status === 'testing') {
        const tester = all(`SELECT e.*, (SELECT COUNT(*) FROM runs r WHERE r.employee_id = e.id) AS used FROM employees e JOIN departments d ON d.id = e.department_id
          WHERE d.name = 'QA' AND e.status = 'active' AND e.id != ? ORDER BY CASE e.level WHEN 'hod' THEN 1 ELSE 0 END, used, e.id`, author.id)[0];
        if (tester) job('test', 'qa-engineer', tester, extra);
        else waiting.push(`Task #${t.id} is waiting for a QA employee`);
      } else {
        const team = ['lead', 'hod'].includes(author.level)
          ? all("SELECT * FROM employees WHERE manager_id = ? AND status = 'active'", author.id) : [];
        if (team.length) job('delegate', code ? 'team-lead' : 'reviewer', author, extra);
        else if (author.level === 'cto') waiting.push(`Task #${t.id} is assigned to the CTO. Give it to a department`);
        else job('work', code ? 'developer' : 'specialist', author, extra);
      }
    }
    for (const b of all("SELECT id, blocker FROM tasks WHERE status = 'blocked' AND waiting_on IS NULL")) waiting.push(`Task #${b.id} is blocked: ${b.blocker}`);
    const pending = one("SELECT COUNT(*) AS n FROM approvals WHERE status = 'pending'").n;
    if (pending) waiting.push(`${pending} approval request(s) are waiting for you`);
    return { jobs, waiting };
  }

  function roleOf(e) {
    if (e.level === 'cto') return 'cto';
    if (e.level === 'hod') return 'department-head';
    if (e.level === 'lead') return departmentOf(e) === 'Development' ? 'team-lead' : 'reviewer';
    if (departmentOf(e) === 'Development') return 'developer';
    return departmentOf(e) === 'QA' ? 'qa-engineer' : 'specialist';
  }

  // Who is working and who is free, for the CEO.
  function agents() {
    return all(`SELECT e.id, e.name, e.level, d.name AS department,
        (SELECT r.step FROM runs r WHERE r.employee_id = e.id AND r.status = 'running') AS doing,
        (SELECT r.task_id FROM runs r WHERE r.employee_id = e.id AND r.status = 'running') AS task_id,
        (SELECT COUNT(*) FROM tasks t WHERE t.assignee_id = e.id AND t.status != 'done') AS open_tasks
      FROM employees e LEFT JOIN departments d ON d.id = e.department_id WHERE e.status = 'active' ORDER BY e.id`)
      .map((a) => ({ ...a, free: !a.doing, model: modelFor(store.get('employees', a.id), roleOf(store.get('employees', a.id))) }));
  }

  // Everything the dashboard's Automation page shows.
  const view = () => ({
    settings: settings(), spent: spent(), limit: limitReached(null), waiting: plan().waiting, agents: agents(), roles: ROLES,
    runs: all('SELECT * FROM runs ORDER BY id DESC LIMIT 60'),
  });

  return { settings, setSchedule, setModel, modelFor, setBudget, setOption, pause, spent, limitReached, release, runRoutines, plan, roleOf, agents, view };
}

module.exports = { createAutomation, inWindow, ROLES, DEFAULTS };
