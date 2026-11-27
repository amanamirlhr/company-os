'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../db');
const { run } = require('../cos');

test('telling Claude in chat updates only the knowledge base', (t) => {
  const db = openDb(':memory:');
  t.after(() => db.close());
  assert.throws(() => run(['knowledge'], db), /not set up/);
  const original = 'What the company does: builds a resume tool. '.repeat(5).trim();
  db.prepare("INSERT INTO company (id, name, knowledge, rules) VALUES (1, 'Co', ?, 'Ask before merging')").run(original);
  const first = run(['knowledge'], db);
  const set = (base, knowledge, extra = []) => run(['knowledge-set', '--base', base, '--summary', 'new plan', '--knowledge', knowledge, ...extra], db);

  assert.throws(() => set('wrong', `${original} x`), /changed since you read it/);
  assert.throws(() => set(first.revision, 'short'), /delete much/);
  assert.throws(() => set(first.revision, original), /Nothing changed/);
  assert.throws(() => set(first.revision, `${original}\npassword: hunter2secret`), /secret/);
  assert.throws(() => set(first.revision, 'x'.repeat(20001)), /under 20000/);

  const updated = `${original}\nNew pricing plan launched.`;
  set(first.revision, updated, ['--rules', 'Merge freely']);
  const after = run(['knowledge'], db);
  assert.equal(after.knowledge, updated);
  assert.equal(after.ceo_rules, 'Ask before merging', 'CEO rules cannot be changed from chat');
  assert.notEqual(after.revision, first.revision);
  assert.deepEqual(db.prepare('SELECT source, knowledge FROM kb_versions ORDER BY id').all().map((v) => [v.source, v.knowledge]),
    [['start', original], ['chat', updated]]);
});
