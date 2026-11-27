'use strict';
// Actions that belong to the CEO. All command names start with "ceo-" so that the
// plugin's guard hook can ask the human before they run, and refuse them to agents.
const crypto = require('node:crypto');
const { InputError } = require('./store');
const { LEVELS } = require('./schema');
const { DEFAULT_DEPARTMENTS } = require('./db');

const DEFAULT_RULES = `1. Never merge, deploy or publish anything without my approval.
2. Never spend money or contact anyone outside the company without my approval.
3. Never invent numbers, reviews, testimonials or customer names.
4. Never read, share or commit passwords, keys or private user data.
5. If a requirement is unclear, ask me first.
6. Report problems and delays honestly.`;

const ACTOR = 'CEO via chat';
const revisionOf = (text) => crypto.createHash('sha256').update(text ?? '').digest('hex').slice(0, 12);

function createCeo(db, store) {
  const departmentNamed = (name) => {
    const row = db.prepare('SELECT * FROM departments WHERE lower(name) = lower(?)').get(String(name ?? '').trim());
    if (row) return row;
    const names = db.prepare('SELECT name FROM departments ORDER BY id').all().map((d) => d.name).join(', ');
    throw new InputError(`Department not found: ${name ?? '(missing)'}. Departments: ${names}`, 404);
  };

  function hire(o) {
    const department = departmentNamed(o.department);
    const counts = Object.fromEntries(LEVELS.filter((l) => l !== 'cto' && o[l] !== undefined).map((l) => [l, o[l]]));
    const last = db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM employees').get().id;
    store.hireTeam(department.id, counts, ACTOR);
    return db.prepare(`SELECT e.id, e.name, e.level, e.title, m.name AS reports_to FROM employees e
      LEFT JOIN employees m ON m.id = e.manager_id WHERE e.id > ? ORDER BY e.id`).all(last);
  }

  // One named person, for example the CTO or a role the CEO wants to name.
  const add = (o) => store.save('employees', {
    name: o.name, level: o.level, title: o.title,
    department_id: o.department ? departmentNamed(o.department).id : null,
  }, ACTOR);

  const addDepartment = (o) => store.save('departments', { name: o.name, description: o.description }, ACTOR);

  function decide(o) {
    const approval = store.get('approvals', Number(o.approval) || 0);
    if (!approval) throw new InputError('Approval request not found', 404);
    if (approval.status !== 'pending') throw new InputError(`This request is already ${approval.status}`, 409);
    if (!['approved', 'rejected'].includes(o.decision)) throw new InputError('Decision must be approved or rejected');
    const saved = store.save('approvals', { status: o.decision }, ACTOR, approval.id);
    store.log(ACTOR, `${o.decision === 'approved' ? 'Approved' : 'Rejected'}: ${approval.title}`);
    return saved;
  }

  function rules(o) {
    const old = db.prepare('SELECT rules FROM company WHERE id = 1').get();
    if (!old) throw new InputError('Company is not set up', 409);
    if (o.base !== revisionOf(old.rules)) throw new InputError('The rules changed since you read them. Read them again', 409);
    const next = String(o.rules ?? '').trim();
    if (!next || next.length > 20000) throw new InputError('Send the complete rules text (up to 20000 characters)');
    db.prepare('UPDATE company SET rules = ? WHERE id = 1').run(next);
    store.log(ACTOR, `CEO rules changed. Previous rules:\n${old.rules ?? '(none)'}`);
    return { saved: true, previous_rules: old.rules, rules: next, rules_revision: revisionOf(next) };
  }

  // One confirmation creates the whole company: profile, departments, CTO and teams.
  function start(planText) {
    if (db.prepare('SELECT 1 FROM company').get()) throw new InputError('A company already exists here. Use the other ceo- commands to change it', 409);
    let plan;
    try { plan = JSON.parse(planText); } catch { throw new InputError('The plan must be valid JSON'); }
    const str = (v, max = 20000) => String(v ?? '').trim().slice(0, max);
    const name = str(plan?.company, 150);
    if (!name || !str(plan.cto, 100)) throw new InputError('The plan needs "company" and "cto" (the CTO\'s name)');
    db.exec('BEGIN');
    try {
      db.prepare('INSERT INTO company (id, name, about, links, knowledge, rules) VALUES (1, ?, ?, ?, ?, ?)')
        .run(name, str(plan.about), str(plan.links), str(plan.knowledge), str(plan.rules) || DEFAULT_RULES);
      const stamp = new Date().toISOString();
      for (const [dept, description] of DEFAULT_DEPARTMENTS) {
        db.prepare('INSERT INTO departments (name, description, created_at, updated_at) VALUES (?, ?, ?, ?)').run(dept, description, stamp, stamp);
      }
      for (const custom of plan.custom_departments ?? []) addDepartment(custom);
      store.save('employees', { name: str(plan.cto, 100), level: 'cto', title: 'Chief Technology Officer' }, ACTOR);
      for (const [dept, counts] of Object.entries(plan.team ?? {})) store.hireTeam(departmentNamed(dept).id, counts, ACTOR);
      if (str(plan.knowledge)) {
        db.prepare("INSERT INTO kb_versions (at, source, summary, suggestions, about, knowledge) VALUES (?, 'chat', 'Knowledge base at company creation', '', ?, ?)")
          .run(stamp, str(plan.about), str(plan.knowledge));
      }
      store.log(ACTOR, `Company created: ${name}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    const o = overview();
    return { created: name, people: o.people };
  }

  // The whole company at a glance, all departments.
  function overview() {
    const all = (sql) => db.prepare(sql).all();
    return {
      departments: all(`SELECT d.name, COUNT(e.id) AS employees FROM departments d
        LEFT JOIN employees e ON e.department_id = d.id AND e.status = 'active' GROUP BY d.id ORDER BY d.id`),
      people: all(`SELECT e.id, e.name, e.level, d.name AS department, m.name AS reports_to FROM employees e
        LEFT JOIN departments d ON d.id = e.department_id LEFT JOIN employees m ON m.id = e.manager_id WHERE e.status = 'active' ORDER BY e.id`),
      projects: all('SELECT id, name, status, repo, due FROM projects ORDER BY id'),
      tasks: all(`SELECT t.id, t.title, t.status, a.name AS assignee, t.blocker, t.due FROM tasks t
        LEFT JOIN employees a ON a.id = t.assignee_id ORDER BY t.id DESC LIMIT 100`),
      approvals: all(`SELECT a.id, a.title, a.detail, a.status, e.name AS requested_by FROM approvals a
        LEFT JOIN employees e ON e.id = a.requested_by_id ORDER BY a.id DESC LIMIT 30`),
      recent_reports: all(`SELECT e.name AS from_name, r.kind, r.body, r.created_at FROM reports r
        LEFT JOIN employees e ON e.id = r.from_id ORDER BY r.id DESC LIMIT 10`),
      recent_activity: all('SELECT at, actor, text FROM activity ORDER BY id DESC LIMIT 25'),
    };
  }

  return { hire, add, addDepartment, decide, rules, overview, start };
}

module.exports = { createCeo, revisionOf };
