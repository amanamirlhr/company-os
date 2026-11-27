'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cos-home-'));
process.env.COMPANY_HOME = home;
const { openDb } = require('../db');
const { run } = require('../cos');
const { createApp } = require('../server');
const { taskDir } = require('../dbpath');

const plan = JSON.stringify({
  company: 'Plan Co', cto: 'Chief', about: 'A', knowledge: 'K',
  team: { SEO: { lead: 1, mid: 1 }, Accounts: { mid: 1 }, Podcasts: { mid: 1 } },
  custom_departments: [{ name: 'Podcasts', description: 'Audio' }],
});

test.after(() => fs.rmSync(home, { recursive: true, force: true }));

test('one plan creates the company, or nothing at all', (t) => {
  const db = openDb(':memory:');
  t.after(() => db.close());
  assert.throws(() => run(['ceo-start', '--plan', 'not json'], db), /valid JSON/);
  assert.throws(() => run(['ceo-start', '--plan', JSON.stringify({ company: 'X', cto: 'C', team: { Nope: { mid: 1 } } })], db), /Department not found/);
  assert.equal(run(['check'], db).company_exists, false, 'a failed plan leaves nothing behind');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM employees').get().n, 0);
  const made = run(['ceo-start', '--plan', plan], db);
  assert.equal(made.people.length, 5);
  assert.match(run(['knowledge'], db).ceo_rules, /without my approval/);
  assert.throws(() => run(['ceo-start', '--plan', plan], db), /already exists/);
});

test('work outside Development is a file that a manager reviews', (t) => {
  const db = openDb(':memory:');
  t.after(() => db.close());
  const cmd = (...args) => run(args.map(String), db);
  const people = cmd('ceo-start', '--plan', plan).people;
  const find = (department, level) => people.find((p) => p.department === department && p.level === level);
  const cto = people.find((p) => p.level === 'cto');
  const lead = find('SEO', 'lead');
  const writer = find('SEO', 'mid');
  const id = cmd('task-add', '--as', cto.id, '--title', 'Audit', '--details', 'Accept: report', '--assignee', lead.id).id;
  cmd('delegate', '--as', lead.id, '--task', id, '--assignee', writer.id);
  assert.throws(() => cmd('start', '--as', cto.id, '--task', id), /Only the assigned/);
  cmd('start', '--as', writer.id, '--task', id);
  const submit = (file) => cmd('submit', '--as', writer.id, '--task', id, '--note', 'done', ...(file ? ['--file', file] : []));
  assert.throws(() => submit(), /Delivered file/);
  assert.throws(() => submit('audit.md'), /File not found/);
  fs.writeFileSync(path.join(taskDir(id), 'empty.md'), '');
  assert.throws(() => submit('empty.md'), /empty/);
  fs.writeFileSync(path.join(home, 'outside.md'), 'x');
  assert.throws(() => submit(path.join(home, 'outside.md')), /must be inside/);
  assert.throws(() => submit('../../outside.md'), /must be inside/);
  fs.writeFileSync(path.join(taskDir(id), 'audit.md'), '# Audit');
  assert.equal(submit('audit.md').status, 'review');
  assert.throws(() => cmd('review', '--as', writer.id, '--task', id, '--verdict', 'pass', '--note', 'n'), /lead, HOD or CTO/);
  const result = cmd('review', '--as', lead.id, '--task', id, '--verdict', 'pass', '--note', 'read it');
  assert.equal(result.task.status, 'done', 'no QA step for non-code work');

  const accounts = find('Accounts', 'mid');
  assert.equal(cmd('invoice-draft', '--as', accounts.id, '--client', 'C', '--amount', 10).status, 'draft');
  assert.throws(() => cmd('invoice-draft', '--as', writer.id, '--client', 'C', '--amount', 10), /Only Accounts/);
  assert.throws(() => cmd('lead-add', '--as', writer.id, '--title', 'L'), /Only BD/);
});

test('memory files, and a dashboard login for a company made in chat', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cos-cli-'));
  const env = { ...process.env, COMPANY_DB: path.join(dir, 'test.db') };
  delete env.COMPANY_HOME;
  const cli = path.join(__dirname, '..', 'cos.js');
  const out = spawnSync(process.execPath, [cli, 'ceo-start', '--plan', '-'], { input: plan, env, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  const memory = path.join(dir, 'workspace', 'memory');
  assert.match(fs.readFileSync(path.join(memory, 'company.md'), 'utf8'), /# Plan Co/);
  assert.match(fs.readFileSync(path.join(memory, 'team.md'), 'utf8'), /Chief \(CTO\)/);

  const server = createApp(env.COMPANY_DB, { memoryDir: memory });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r)); // closes the database before the folder is removed
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const session = await (await fetch(`${base}/api/session`)).json();
  assert.deepEqual([session.app, session.setUp, session.company], ['company-os', false, 'Plan Co']);
  const setup = await fetch(`${base}/api/setup`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Boss', email: 'b@example.com', password: 'password-123', company: 'Other name', cto: 'Second CTO' }) });
  assert.equal(setup.status, 201);
  const state = await (await fetch(`${base}/api/state`, { headers: { Cookie: setup.headers.get('set-cookie').split(';')[0] } })).json();
  assert.equal(state.company.name, 'Plan Co', 'the existing company is kept');
  assert.equal(state.departments.length, 15);
});

test('the dashboard opens and closes from the command line', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cos-dash-'));
  const env = { ...process.env, COMPANY_DB: path.join(dir, 'test.db') };
  const cli = (...args) => JSON.parse(execFileSync(process.execPath, [path.join(__dirname, '..', 'cos.js'), 'dashboard', '--port', '4477', ...args], { env, encoding: 'utf8' }));
  try {
    assert.equal(cli().running, true);
    assert.equal(cli().note, 'It was already running');
    assert.equal(cli('--action', 'stop').stopped, true);
  } finally {
    try { cli('--action', 'stop'); } catch { /* already stopped */ }
    setTimeout(() => fs.rmSync(dir, { recursive: true, force: true }), 500);
  }
});
