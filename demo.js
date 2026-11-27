'use strict';
// Starts a separate demo company filled with SAMPLE data. Your real data is not touched.
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('./server');
const { openDb } = require('./db');

const dbFile = path.join(__dirname, 'data', 'demo.db');
const port = Number(process.env.PORT) || 4401;
const day = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

async function seed(base, password) {
  let cookie = '';
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
    const json = await res.json();
    if (!res.ok) throw new Error(`${url}: ${json.error}`);
    cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    return json;
  };
  const add = (table, body) => call('POST', `/api/records/${table}`, body);

  await call('POST', '/api/setup', {
    name: 'Demo CEO', email: 'demo@example.com', password, company: 'Sample Software House (DEMO)',
    about: 'Sample data only. Not a real company.', cto: 'Demo CTO',
  });
  let state = await call('GET', '/api/state');
  const dept = (name) => state.departments.find((d) => d.name === name).id;
  const teams = { Development: [2, 3, 3, 2, 1], QA: [1, 1, 2, 1, 0], Design: [1, 1, 1, 0, 1], 'BD & Sales': [1, 1, 1, 1, 0],
    'Project Management': [1, 1, 0, 0, 0], 'Video Editing': [1, 1, 1, 0, 0], SEO: [1, 1, 1, 0, 0], HR: [1, 0, 1, 0, 0], Accounts: [1, 1, 0, 0, 0] };
  for (const [name, [lead, senior, mid, junior, intern]] of Object.entries(teams)) {
    await call('POST', `/api/departments/${dept(name)}/hire`, { hod: 1, lead, senior, mid, junior, intern });
  }
  state = await call('GET', '/api/state');
  const staff = (name, level) => state.employees.filter((e) => e.department_id === dept(name) && e.level === level);

  const shop = await add('projects', { name: 'Online store (sample)', client: 'Sample Client A', status: 'active', due: day(30) });
  const app = await add('projects', { name: 'Booking app (sample)', client: 'Sample Client B', status: 'planning', due: day(60) });

  const plan = [
    ['Development', 'senior', 'Build checkout API', 'in_progress', 5, 'high'],
    ['Development', 'mid', 'Product listing page', 'done', -2, 'medium', 3],
    ['Development', 'junior', 'Cart screen', 'blocked', -1, 'high', 0, 'Waiting for final design from Design'],
    ['Development', 'lead', 'Review checkout pull request', 'review', 2, 'medium'],
    ['Design', 'senior', 'Cart screen design', 'in_progress', 1, 'urgent'],
    ['Design', 'intern', 'Icon set', 'done', -5, 'low', 6],
    ['QA', 'mid', 'Test plan for checkout', 'todo', 7, 'medium'],
    ['QA', 'senior', 'Regression on product pages', 'done', -1, 'medium', 1],
    ['BD & Sales', 'mid', 'Draft proposal for Sample Client C', 'in_progress', 3, 'high'],
    ['Video Editing', 'senior', 'Product demo video', 'todo', 10, 'medium'],
    ['SEO', 'mid', 'Technical SEO audit', 'done', -3, 'medium', 2],
    ['Accounts', 'lead', 'Send milestone 2 invoice', 'todo', -1, 'high'],
  ];
  const pm = staff('Project Management', 'hod')[0];
  for (const [name, level, title, status, due, priority, doneAgo, blocker] of plan) {
    const person = staff(name, level)[0];
    const task = await add('tasks', { title, status, priority, due: day(due), blocker, assignee_id: person.id,
      assigned_by_id: name === 'Design' || name === 'QA' ? pm.id : person.manager_id, project_id: shop.id });
    if (status === 'done') {
      await add('worklogs', { employee_id: person.id, task_id: task.id, minutes: 25 + doneAgo * 7, day: day(-doneAgo), note: 'Sample entry' });
    }
  }
  await add('tasks', { title: 'Requirements for booking app', project_id: app.id, department_id: dept('Business Analysis') });

  for (const person of [staff('Development', 'junior')[0], staff('Development', 'lead')[0], staff('Development', 'hod')[0]]) {
    await add('reports', { from_id: person.id, kind: 'status', body: 'Sample report: cart screen is waiting on the final design. Checkout API is in progress.' });
  }
  await add('meetings', { title: 'Weekly department heads (sample)', participants: 'CTO, Development HOD, Design HOD, QA HOD', notes: 'Discussed the blocked cart screen.', actions: 'Design to deliver the cart screen first.' });
  await add('approvals', { title: 'Deploy checkout to production (sample)', detail: 'Needs CEO approval after QA passes.', requested_by_id: staff('Development', 'hod')[0].id });
  for (const [title, stage, value] of [['Portal rebuild', 'new', 3000], ['CRM integration', 'qualified', 4500], ['Mobile app', 'proposal', 12000], ['Support retainer', 'won', 2400]]) {
    await add('leads', { title: `${title} (sample)`, stage, value });
  }
  for (const [milestone, status, amount, due] of [['Milestone 1', 'paid', 2500, -20], ['Milestone 2', 'overdue', 2500, -2], ['Milestone 3', 'draft', 5000, 25]]) {
    await add('invoices', { client: 'Sample Client A', project_id: shop.id, milestone, status, amount, due: day(due) });
  }
  return () => cookie;
}

// Automation, history and teamwork examples, so every page of the demo has something to show.
async function seedAutomation(base, cookieOf) {
  const call = async (url, body) => {
    const res = await fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookieOf() }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`${url}: ${(await res.json()).error}`);
    return res.json();
  };
  const db = openDb(dbFile);
  const person = (department, level) => db.prepare('SELECT e.id FROM employees e JOIN departments d ON d.id = e.department_id WHERE d.name = ? AND e.level = ? ORDER BY e.id').get(department, level).id;
  const social = person('SEO', 'mid');
  await call('/api/automation', { kind: 'schedule', enabled: 'on', always: 'off', from: '09:00', to: '18:00', days: '1,2,3,4,5,6' });
  await call('/api/automation', { kind: 'budget', daily: 5, run: 1, runs: 40 });
  await call('/api/automation', { kind: 'model', scope: 'default', model: 'sonnet' });
  await call('/api/automation', { kind: 'model', scope: 'role', target: 'developer', model: 'opus' });
  await call('/api/automation', { kind: 'model', scope: 'department', target: 'SEO', model: 'haiku' });
  await call('/api/records/routines', { title: 'Weekly SEO check (sample)', details: 'Sample routine', assignee_id: social, every: 'weekly' });
  await call('/api/records/orders', { text: 'Plan the booking app (sample order)', status: 'queued' });
  await call('/api/records/messages', { from_id: person('Development', 'hod'), to_id: person('Development', 'lead'), body: 'Is the cart screen still blocked? (sample)', answer: 'Yes, waiting for the design. (sample)' });

  const done = db.prepare("SELECT id, assignee_id FROM tasks WHERE title = 'Product listing page'").get();
  const lead = db.prepare('SELECT manager_id AS id FROM employees WHERE id = ?').get(done.assignee_id).id;
  const tester = person('QA', 'mid');
  for (const [stage, by, note] of [['submitted', done.assignee_id, 'Sample: built the product list and added tests.'],
    ['code_review', lead, 'Sample: read the change and ran the tests.'], ['qa', tester, 'Sample: checked each acceptance criterion.']]) {
    await call('/api/records/reviews', { task_id: done.id, by_id: by, stage, verdict: 'pass', note, commit_ref: 'sample0commit' });
  }
  // Spread sample history over the last days so the charts have a shape.
  db.prepare("SELECT id FROM tasks WHERE status = 'done' ORDER BY id").all()
    .forEach((t, i) => db.prepare('UPDATE tasks SET completed_at = ? WHERE id = ?').run(day(-[9, 6, 3, 1][i % 4]), t.id));
  const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
  const addRun = db.prepare('INSERT INTO runs (started_at, finished_at, employee_id, task_id, step, model, status, cost_usd, summary) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  addRun.run(ago(42), ago(39), done.assignee_id, done.id, 'work', 'opus', 'ok', 0.21, 'Sample run');
  addRun.run(ago(38), ago(37), lead, done.id, 'review', 'sonnet', 'ok', 0.06, 'Sample run');
  addRun.run(ago(36), ago(35), tester, done.id, 'test', 'sonnet', 'ok', 0.07, 'Sample run');
  addRun.run(ago(12), ago(11), social, null, 'answer', 'haiku', 'ok', 0.004, 'Sample run');
  addRun.run(ago(2), null, person('Design', 'senior'), null, 'work', 'sonnet', 'running', 0, 'Sample run');
  db.close();
}

(async () => {
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(dbFile + suffix, { force: true });
  const password = 'demo1234'; // fixed on purpose: sample data, this computer only
  const server = createApp(dbFile);
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  const session = await seed(`http://127.0.0.1:${port}`, password);
  await seedAutomation(`http://127.0.0.1:${port}`, session);
  console.log(`DEMO (sample data) is running: http://localhost:${port}\n  Email:    demo@example.com\n  Password: ${password}`);
})().catch((error) => { console.error(error.message); process.exit(1); });
