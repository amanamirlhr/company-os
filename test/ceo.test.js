'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { openDb, DEFAULT_DEPARTMENTS } = require('../db');
const { createStore } = require('../store');
const { run } = require('../cos');
const { judge } = require('../hooks/guard');

test('CEO actions from chat', (t) => {
  const db = openDb(':memory:');
  t.after(() => db.close());
  const store = createStore(db);
  db.prepare("INSERT INTO company (id, name, rules) VALUES (1, 'Co', 'Old rule')").run();
  for (const [name] of DEFAULT_DEPARTMENTS) store.save('departments', { name }, 'test');
  const cmd = (...args) => run(args.map(String), db);
  const cto = cmd('ceo-add', '--name', 'Chief', '--level', 'cto');

  assert.throws(() => cmd('ceo-hire', '--department', 'Nowhere', '--mid', 1), /Department not found/);
  const hired = cmd('ceo-hire', '--department', 'development', '--lead', 1, '--mid', 2);
  assert.equal(hired.length, 3);
  assert.deepEqual(hired.map((p) => p.reports_to), ['Chief', hired[0].name, hired[0].name]);
  cmd('ceo-hire', '--department', 'QA', '--mid', 1);
  assert.equal(cmd('check').ready, true);
  cmd('ceo-department', '--name', 'Research', '--description', 'New');
  assert.equal(cmd('overview').departments.find((d) => d.name === 'Development').employees, 3);

  const approval = cmd('approval-add', '--as', cto.id, '--title', 'Merge', '--detail', 'd');
  assert.throws(() => cmd('ceo-decide', '--approval', approval.id, '--decision', 'maybe'), /approved or rejected/);
  assert.equal(cmd('ceo-decide', '--approval', approval.id, '--decision', 'approved').status, 'approved');
  assert.throws(() => cmd('ceo-decide', '--approval', approval.id, '--decision', 'rejected'), /already approved/);

  const { rules_revision: revision } = cmd('knowledge');
  assert.throws(() => cmd('ceo-rules', '--base', 'stale', '--rules', 'x'), /changed since/);
  assert.equal(cmd('ceo-rules', '--base', revision, '--rules', 'New rule').previous_rules, 'Old rule');
  assert.equal(cmd('knowledge').ceo_rules, 'New rule');
});

test('guard: the human confirms CEO commands and agents are refused', () => {
  const call = (command, extra = {}) => judge({ tool_input: { command }, ...extra })?.[0] ?? null;
  const agent = { agent_id: 'a1', agent_type: 'company-os:developer' };
  for (const name of ['ceo-hire', 'ceo-add', 'ceo-department', 'ceo-decide', 'ceo-rules']) {
    const command = `node "D:/CompanyOS/cos.js" ${name} --x 1`;
    assert.equal(call(command), 'ask');
    assert.equal(call(command, agent), 'deny');
    assert.equal(call(command, { agent_id: 'b2', agent_type: 'general-purpose' }), 'deny');
  }
  assert.equal(call('node cos.js ceo-start --plan -', agent), 'deny');
  assert.equal(call('cd D:/CompanyOS && node cos.js ceo-decide --approval 1'), 'ask');
  assert.equal(call('node D:/CompanyOS/cos.js knowledge-set --base x', agent), 'deny');
  assert.equal(call('node D:/CompanyOS/cos.js knowledge-set --base x'), null);
  assert.equal(call('sqlite3 ~/.companyos/company.db', agent), 'deny');
  assert.equal(call('node D:/CompanyOS/cos.js submit --as 4', agent), null);
  assert.equal(call('git status', agent), null);
  assert.equal(call('echo ceo-rules'), null, 'unrelated commands are left alone');

  // The script as Claude Code runs it.
  const script = path.join(__dirname, '..', 'hooks', 'guard.js');
  const hook = (input) => spawnSync(process.execPath, [script], { input, encoding: 'utf8' });
  const asked = hook(JSON.stringify({ tool_input: { command: 'node cos.js ceo-hire --mid 1' } }));
  assert.equal(JSON.parse(asked.stdout).hookSpecificOutput.permissionDecision, 'ask');
  assert.equal(hook('broken ceo-hire').status, 2);
  assert.equal(hook('broken').status, 0);
});
