'use strict';
// All reads and writes of company data go through here, so the rules apply
// to the web dashboard now and to the agents later.
const { ENTITIES } = require('./schema');

class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const now = () => new Date().toISOString();
const today = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

function createStore(db) {
  const entityOf = (table) => {
    if (!Object.hasOwn(ENTITIES, table)) throw new InputError('Unknown record type', 404);
    return ENTITIES[table];
  };
  const get = (table, id) => db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
  const log = (actor, message) =>
    db.prepare('INSERT INTO activity (at, actor, text) VALUES (?, ?, ?)').run(now(), actor, message);

  function clean(table, input) {
    const { fields } = entityOf(table);
    const out = {};
    for (const [name, f] of Object.entries(fields)) {
      if (f.auto || !Object.hasOwn(input, name)) continue;
      let value = input[name];
      if (value === '' || value === undefined) value = null;
      if (value !== null) {
        if (f.type === 'int' || f.type === 'money' || f.type === 'ref') {
          value = Number(value);
          if (!Number.isFinite(value) || value < 0) throw new InputError(`${f.label}: enter a valid number`);
          if (f.type !== 'money' && !Number.isInteger(value)) throw new InputError(`${f.label}: enter a whole number`);
          if (f.type === 'ref' && !get(f.ref, value)) throw new InputError(`${f.label}: record not found`);
        } else {
          value = String(value).trim() || null;
          if (value && value.length > 20000) throw new InputError(`${f.label} is too long`);
          if (value && f.type === 'enum' && !f.options.includes(value)) throw new InputError(`${f.label}: invalid choice`);
          if (value && f.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new InputError(`${f.label}: use YYYY-MM-DD`);
        }
      }
      out[name] = value;
    }
    return out;
  }

  const findOne = (sql, ...args) => db.prepare(sql).get(...args)?.id ?? null;

  function autoManager(row, selfId) {
    const cto = () => findOne("SELECT id FROM employees WHERE level = 'cto' AND id != ?", selfId);
    if (row.level === 'cto') return null;
    if (row.level === 'hod') return cto();
    if (!row.department_id) return cto();
    const hod = () => findOne("SELECT id FROM employees WHERE level = 'hod' AND department_id = ? AND id != ?", row.department_id, selfId);
    if (row.level === 'lead') return hod() ?? cto();
    // Everyone else joins the lead who currently has the fewest direct reports.
    const lead = findOne(`SELECT e.id FROM employees e LEFT JOIN employees r ON r.manager_id = e.id
      WHERE e.level = 'lead' AND e.department_id = ? AND e.id != ?
      GROUP BY e.id ORDER BY COUNT(r.id), e.id`, row.department_id, selfId);
    return lead ?? hod() ?? cto();
  }

  function applyRules(table, row, previous) {
    const selfId = previous?.id ?? 0;
    if (table === 'employees' && String(row.level).toLowerCase() === 'cto') row.manager_id = null; // reports to the CEO
    if (table === 'departments') {
      if (findOne('SELECT id FROM departments WHERE lower(name) = lower(?) AND id != ?', row.name, selfId))
        throw new InputError('A department with this name already exists');
    }
    if (table === 'employees') {
      if (['cto', 'hod', 'lead', 'senior', 'mid', 'junior', 'intern'].includes(row.level.toLowerCase())) row.level = row.level.toLowerCase();
      if (row.level === 'cto') {
        row.department_id = null;
        if (findOne("SELECT id FROM employees WHERE level = 'cto' AND id != ?", selfId)) throw new InputError('The company already has a CTO');
      }
      if (row.level === 'hod') {
        if (!row.department_id) throw new InputError('A HOD needs a department');
        if (findOne("SELECT id FROM employees WHERE level = 'hod' AND department_id = ? AND id != ?", row.department_id, selfId))
          throw new InputError('This department already has a HOD');
      }
      // A promotion or transfer drops the old reporting line unless a new one was chosen.
      const moved = previous && (previous.level !== row.level || previous.department_id !== row.department_id);
      if (row.level !== 'cto' && (!row.manager_id || (moved && row.manager_id === previous.manager_id))) row.manager_id = autoManager(row, selfId);
      const seen = new Set();
      for (let m = row.manager_id; m; m = get('employees', m)?.manager_id) {
        if (m === selfId || seen.has(m)) throw new InputError('Reporting line would form a loop');
        seen.add(m);
      }
    }
    if (table === 'tasks') {
      if (!row.department_id && row.assignee_id) row.department_id = get('employees', row.assignee_id).department_id;
      if (row.status === 'blocked' && !row.blocker) throw new InputError('Write why the task is blocked');
      row.completed_at = row.status === 'done' ? (previous?.completed_at ?? today()) : null;
    }
    if (table === 'worklogs') {
      if (row.minutes < 1 || row.minutes > 1440) throw new InputError('Minutes must be between 1 and 1440');
      row.day ??= today();
    }
    if (table === 'reports' && !row.to_id) row.to_id = get('employees', row.from_id).manager_id;
    if (table === 'meetings') row.day ??= today();
  }

  const label = (table, row) =>
    row.name ?? row.title ?? (table === 'invoices' ? `${row.client} ${row.amount}` : `#${row.id}`);

  function save(table, input, actor, id) {
    const { fields, one } = entityOf(table);
    const previous = id ? get(table, id) : null;
    if (id && !previous) throw new InputError('Record not found', 404);
    const row = {};
    for (const [name, f] of Object.entries(fields)) row[name] = previous ? previous[name] : (f.default ?? null);
    Object.assign(row, clean(table, input));
    for (const [name, f] of Object.entries(fields)) {
      if (f.type === 'enum') row[name] ??= f.default;
      if (f.required && (row[name] === null || row[name] === '')) throw new InputError(`${f.label} is required`);
    }
    applyRules(table, row, previous);
    const names = Object.keys(fields);
    const values = names.map((n) => row[n]);
    let rowId = id;
    if (previous) {
      db.prepare(`UPDATE ${table} SET ${names.map((n) => `${n} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
        .run(...values, now(), id);
    } else {
      rowId = Number(db.prepare(`INSERT INTO ${table} (${names.join(', ')}, created_at, updated_at) VALUES (${names.map(() => '?').join(', ')}, ?, ?)`)
        .run(...values, now(), now()).lastInsertRowid);
    }
    if (table === 'employees' && row.level === 'cto') {
      db.prepare("UPDATE employees SET manager_id = ? WHERE level = 'hod' AND manager_id IS NULL").run(rowId);
    }
    if (table === 'employees' && row.level === 'hod') {
      db.prepare(`UPDATE employees SET manager_id = ? WHERE level = 'lead' AND department_id = ?
        AND (manager_id IS NULL OR manager_id IN (SELECT id FROM employees WHERE level = 'cto'))`).run(rowId, row.department_id);
    }
    const saved = get(table, rowId);
    const change = previous && saved.status !== previous.status ? ` → ${String(saved.status).replace('_', ' ')}` : '';
    log(actor, `${previous ? 'Updated' : 'Added'} ${one.toLowerCase()}: ${label(table, saved)}${change}`);
    return saved;
  }

  function remove(table, id, actor) {
    const { one } = entityOf(table);
    const row = get(table, id);
    if (!row) throw new InputError('Record not found', 404);
    if (table === 'departments' && findOne('SELECT id FROM employees WHERE department_id = ?', id))
      throw new InputError('Move or remove this department\'s employees first', 409);
    if (table === 'employees' && findOne('SELECT id FROM employees WHERE manager_id = ?', id))
      throw new InputError('Other employees report to this person. Reassign them first', 409);
    db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
    log(actor, `Removed ${one.toLowerCase()}: ${label(table, row)}`);
  }

  const NAMES = ['Ayaan', 'Hira', 'Bilal', 'Sana', 'Hamza', 'Mahnoor', 'Usman', 'Areeba', 'Zain', 'Iqra', 'Daniyal', 'Noor', 'Saad', 'Eman', 'Fahad', 'Maryam', 'Taha', 'Anaya', 'Rayyan', 'Laiba', 'Ali', 'Fatima', 'Huzaifa', 'Zoya', 'Arham', 'Mehwish', 'Shayan', 'Rida', 'Waleed', 'Kinza'];
  const FAMILY = ['Khan', 'Ahmed', 'Malik', 'Sheikh', 'Qureshi', 'Raza', 'Siddiqui', 'Butt', 'Chaudhry', 'Farooq', 'Javed', 'Iqbal'];

  function freeName() {
    const used = new Set(db.prepare('SELECT lower(name) AS n FROM employees').all().map((r) => r.n));
    for (let i = 0; i < NAMES.length * FAMILY.length; i++) {
      const name = `${NAMES[i % NAMES.length]} ${FAMILY[(i + Math.floor(i / NAMES.length)) % FAMILY.length]}`;
      if (!used.has(name.toLowerCase())) return name;
    }
    return `Agent ${used.size + 1}`;
  }

  // "Hire a team": the CEO says how many of each level, names and reporting lines are filled in.
  function hireTeam(departmentId, counts, actor) {
    const department = get('departments', departmentId);
    if (!department) throw new InputError('Department not found', 404);
    const levels = ['hod', 'lead', 'senior', 'mid', 'junior', 'intern'];
    const wanted = levels.map((level) => [level, Number(counts[level] ?? 0)]);
    if (wanted.some(([, n]) => !Number.isInteger(n) || n < 0 || n > 50)) throw new InputError('Each count must be 0 to 50');
    if (wanted[0][1] > 1) throw new InputError('A department can have only one HOD');
    const total = wanted.reduce((sum, [, n]) => sum + n, 0);
    if (!total) throw new InputError('Enter at least one employee');
    db.exec('SAVEPOINT hire');
    try {
      for (const [level, n] of wanted) {
        for (let i = 0; i < n; i++) {
          const word = { hod: 'Head of', lead: 'Team Lead,', senior: 'Senior,', mid: 'Mid-level,', junior: 'Junior,', intern: 'Intern,' }[level];
          save('employees', { name: freeName(), level, title: `${word} ${department.name}`, department_id: departmentId }, actor);
        }
      }
      db.exec('RELEASE hire');
    } catch (error) {
      db.exec('ROLLBACK TO hire; RELEASE hire');
      throw error;
    }
    return total;
  }

  function snapshot() {
    const data = {};
    for (const table of Object.keys(ENTITIES)) data[table] = db.prepare(`SELECT * FROM ${table} ORDER BY id`).all();
    data.activity = db.prepare('SELECT * FROM activity ORDER BY id DESC LIMIT 200').all();
    data.company = db.prepare('SELECT name, about, links, knowledge, rules, auto_daily, kb_day, kb_error FROM company WHERE id = 1').get() ?? null;
    data.kb_versions = db.prepare('SELECT id, at, source, summary, suggestions FROM kb_versions ORDER BY id DESC LIMIT 30').all();
    return data;
  }

  return { save, remove, hireTeam, snapshot, log, get };
}

module.exports = { createStore, InputError, today };
