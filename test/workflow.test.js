'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { openDb, DEFAULT_DEPARTMENTS } = require('../db');
const { createStore } = require('../store');
const { run } = require('../cos');

test('agent workflow rules', (t) => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'cos-repo-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).trim();
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'first');
  const commit = git('rev-parse', 'HEAD');

  const db = openDb(':memory:');
  t.after(() => db.close());
  const store = createStore(db);
  db.prepare("INSERT INTO company (id, name) VALUES (1, 'Test Co')").run();
  for (const [name] of DEFAULT_DEPARTMENTS) store.save('departments', { name }, 'test');
  const dept = (name) => db.prepare('SELECT id FROM departments WHERE name = ?').get(name).id;
  const cto = store.save('employees', { name: 'C', level: 'cto' }, 'test').id;
  assert.equal(run(['check'], db).ready, false);
  store.hireTeam(dept('Development'), { hod: 1, lead: 2, mid: 2 }, 'test');
  store.hireTeam(dept('QA'), { hod: 1, mid: 1 }, 'test');
  assert.equal(run(['check'], db).ready, true);

  const find = (department, level, n = 0) => db.prepare('SELECT * FROM employees WHERE department_id = ? AND level = ? ORDER BY id').all(dept(department), level)[n];
  const lead = find('Development', 'lead');
  const otherLead = find('Development', 'lead', 1);
  const dev = db.prepare("SELECT * FROM employees WHERE manager_id = ? AND level = 'mid'").get(lead.id);
  const qa = find('QA', 'mid');
  const cmd = (...args) => run(args.map(String), db);
  const refuses = (pattern, ...args) => assert.throws(() => cmd(...args), pattern);

  const project = cmd('project-add', '--as', cto, '--name', 'P', '--repo', repo);
  refuses(/Only the CTO/, 'task-add', '--as', dev.id, '--title', 'x', '--details', 'y', '--assignee', qa.id);
  const id = cmd('task-add', '--as', cto, '--title', 'Feature', '--details', 'Do it. Accept: works.', '--assignee', lead.id, '--project', project.id).id;
  refuses(/not in your team|only delegate/, 'delegate', '--as', otherLead.id, '--task', id, '--assignee', dev.id);
  cmd('delegate', '--as', lead.id, '--task', id, '--assignee', dev.id);

  refuses(/Only the assigned/, 'start', '--as', lead.id, '--task', id);
  refuses(/must be "in_progress"/, 'submit', '--as', dev.id, '--task', id, '--commit', commit, '--note', 'n');
  cmd('start', '--as', dev.id, '--task', id);
  refuses(/does not exist/, 'submit', '--as', dev.id, '--task', id, '--commit', 'deadbeef', '--note', 'n');
  refuses(/commit hash/, 'submit', '--as', dev.id, '--task', id, '--commit', '--help', '--note', 'n');
  assert.equal(cmd('submit', '--as', dev.id, '--task', id, '--commit', commit.slice(0, 8), '--note', 'built').status, 'review');
  assert.equal(db.prepare('SELECT minutes FROM worklogs WHERE task_id = ?').get(id).minutes, 1);

  refuses(/must be "testing"/, 'test', '--as', qa.id, '--task', id, '--verdict', 'pass', '--note', 'n');
  refuses(/lead, HOD or CTO/, 'review', '--as', dev.id, '--task', id, '--verdict', 'pass', '--note', 'n');
  refuses(/lead, HOD or CTO/, 'review', '--as', otherLead.id, '--task', id, '--verdict', 'pass', '--note', 'n');
  refuses(/required/, 'review', '--as', lead.id, '--task', id, '--verdict', 'pass', '--note', ' ');
  assert.equal(cmd('review', '--as', lead.id, '--task', id, '--verdict', 'pass', '--note', 'read diff').task.status, 'testing');
  refuses(/Only the QA/, 'test', '--as', lead.id, '--task', id, '--verdict', 'pass', '--note', 'n');
  assert.equal(cmd('test', '--as', qa.id, '--task', id, '--verdict', 'fail', '--note', 'bug').task.status, 'todo');

  const again = (stage) => {
    cmd('start', '--as', dev.id, '--task', id);
    cmd('submit', '--as', dev.id, '--task', id, '--commit', commit, '--note', 'fixed');
    return stage();
  };
  again(() => cmd('review', '--as', lead.id, '--task', id, '--verdict', 'fail', '--note', 'no'));
  const third = again(() => cmd('review', '--as', lead.id, '--task', id, '--verdict', 'fail', '--note', 'still no'));
  assert.equal(third.escalate, true);
  assert.equal(third.task.status, 'blocked');
  refuses(/Only the CTO or/, 'unblock', '--as', dev.id, '--task', id);
  cmd('unblock', '--as', cto, '--task', id);
  again(() => cmd('review', '--as', lead.id, '--task', id, '--verdict', 'pass', '--note', 'ok'));
  const done = cmd('test', '--as', qa.id, '--task', id, '--verdict', 'pass', '--note', 'all criteria pass');
  assert.equal(done.task.status, 'done');
  assert.ok(done.task.completed_at);

  assert.equal(cmd('approval-add', '--as', cto, '--title', 'Merge', '--detail', 'd').status, 'pending');
  refuses(/Unknown command/, 'approve', '--as', cto);
});
