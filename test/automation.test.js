'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cos-auto-'));
process.env.COMPANY_HOME = home;
delete process.env.COMPANY_AGENT;
const { openDb } = require('../db');
const { run } = require('../cos');
const { createStore } = require('../store');
const { createAutomation, inWindow } = require('../automation');
const { createRunner, toolsFor, promptFor } = require('../runner');
const { holdMeeting } = require('../meeting');
const { taskDir } = require('../dbpath');

test.after(() => fs.rmSync(home, { recursive: true, force: true }));

const PLAN = JSON.stringify({
  company: 'Auto Co', cto: 'Chief',
  team: { SEO: { lead: 1, mid: 2 }, Design: { mid: 1 }, 'Social Media': { mid: 1 }, Development: { lead: 1, mid: 1 }, QA: { mid: 1 } },
});

function company(t) {
  const db = openDb(':memory:');
  t.after(() => db.close());
  const cmd = (...args) => run(args.map(String), db);
  const people = cmd('ceo-start', '--plan', PLAN).people;
  const who = (department, level, n = 0) => people.filter((p) => p.department === department && p.level === level)[n];
  const cto = people.find((p) => p.level === 'cto');
  const store = createStore(db);
  const automation = createAutomation(db, store);
  const task = (assignee, title = 'T', extra = []) => cmd('task-add', '--as', cto.id, '--title', title, '--details', 'Accept: ok', '--assignee', assignee.id, ...extra);
  const row = (id) => db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
  return { db, cmd, people, who, cto, store, automation, task, row };
}

// A pretend agent that does what a well behaved agent of each role would do.
function actor(c, overrides = {}) {
  const calls = [];
  const execute = async (job, options) => {
    calls.push({ job, options });
    const id = job.employee.id;
    if (overrides[job.step]) return overrides[job.step](job, options);
    if (job.step === 'delegate') c.cmd('delegate', '--as', id, '--task', job.task.id, '--assignee', c.db.prepare('SELECT id FROM employees WHERE manager_id = ? ORDER BY id').get(id).id);
    if (job.step === 'work') {
      c.cmd('start', '--as', id, '--task', job.task.id);
      fs.writeFileSync(path.join(taskDir(job.task.id), 'out.md'), 'result');
      c.cmd('submit', '--as', id, '--task', job.task.id, '--file', 'out.md', '--note', 'done');
    }
    if (job.step === 'review') c.cmd('review', '--as', id, '--task', job.task.id, '--verdict', 'pass', '--note', 'checked');
    if (job.step === 'answer') c.cmd('answer', '--as', id, '--message', job.message.id, '--note', 'the answer');
    if (job.step === 'plan') c.task(c.who('Design', 'mid'), 'Planned from order');
    return { ok: true, text: 'ok', cost: 0.1, input: 100, output: 10 };
  };
  return { execute, calls };
}

test('working hours: days, overnight shifts, round the clock and off', () => {
  const at = (day, hour, minute = 0) => new Date(2026, 10, 22 + day, hour, minute); // 22 Nov 2026 is a Sunday
  const office = { enabled: true, always: false, days: [1, 2, 3, 4, 5], from: '09:00', to: '18:00' };
  assert.equal(inWindow(office, at(1, 9)), true);
  assert.equal(inWindow(office, at(1, 17, 59)), true);
  assert.equal(inWindow(office, at(1, 18)), false);
  assert.equal(inWindow(office, at(1, 8, 59)), false);
  assert.equal(inWindow(office, at(0, 12)), false, 'Sunday is off');
  const night = { ...office, days: [5], from: '22:00', to: '06:00' };
  assert.equal(inWindow(night, at(5, 23)), true);
  assert.equal(inWindow(night, at(6, 5)), true, "Friday's shift runs into Saturday");
  assert.equal(inWindow(night, at(6, 23)), false);
  assert.equal(inWindow(night, at(5, 5)), false);
  assert.equal(inWindow({ ...office, always: true }, at(0, 3)), true);
  assert.equal(inWindow({ ...office, enabled: false, always: true }, at(1, 12)), false);
});

test('schedule, model and budget settings are validated', (t) => {
  const c = company(t);
  assert.equal(c.automation.settings().schedule.enabled, false, 'off until the CEO turns it on');
  assert.equal(c.automation.settings().allow_code, false);
  for (const bad of [['--from', '9am'], ['--to', '25:00'], ['--from', '10:00', '--to', '10:00'], ['--days', '7'], ['--days', '']])
    assert.throws(() => c.cmd('ceo-schedule', ...bad), /HH:MM|Days/);
  assert.deepEqual(c.cmd('ceo-schedule', '--enabled', 'on', '--days', '5,1,1', '--from', '10:00', '--to', '19:30').days, [1, 5]);

  assert.throws(() => c.cmd('ceo-model', '--scope', 'default', '--model', 'gpt-x'), /Model must be/);
  assert.throws(() => c.cmd('ceo-model', '--scope', 'role', '--target', 'boss', '--model', 'opus'), /Role must be/);
  assert.throws(() => c.cmd('ceo-model', '--scope', 'department', '--target', 'None', '--model', 'opus'), /not found/);
  const writer = c.who('SEO', 'mid');
  const model = () => c.cmd('model', '--as', writer.id, '--role', 'specialist').model;
  assert.equal(model(), 'default');
  c.cmd('ceo-model', '--scope', 'default', '--model', 'sonnet');
  assert.equal(model(), 'sonnet');
  c.cmd('ceo-model', '--scope', 'role', '--target', 'specialist', '--model', 'haiku');
  assert.equal(model(), 'haiku');
  c.cmd('ceo-model', '--scope', 'department', '--target', 'seo', '--model', 'opus');
  assert.equal(model(), 'opus');
  c.cmd('ceo-model', '--scope', 'employee', '--target', writer.id, '--model', 'claude-sonnet-5-5');
  assert.equal(model(), 'claude-sonnet-5-5');
  c.cmd('ceo-model', '--scope', 'employee', '--target', writer.id, '--model', 'default');
  assert.equal(model(), 'opus', 'default removes the override');

  assert.throws(() => c.cmd('ceo-budget', '--daily', '-1'), /between/);
  assert.throws(() => c.cmd('ceo-options', '--parallel', '9'), /1, 2 or 3/);
  c.cmd('ceo-budget', '--daily', '2', '--run', '0.5', '--runs', '10', '--department', 'SEO', '--limit', '1');
  assert.equal(c.automation.settings().budget.departments.SEO, 1);
});

test('the scheduler takes a task through delegate, work and review by itself', async (t) => {
  const c = company(t);
  const lead = c.who('SEO', 'lead');
  const id = c.task(lead, 'Audit').id;
  c.cmd('ceo-model', '--scope', 'role', '--target', 'specialist', '--model', 'haiku');
  const a = actor(c);
  const runner = createRunner(c.db, { execute: a.execute, memory: false });
  const out = await runner.runUntilIdle();
  assert.deepEqual(a.calls.map((x) => [x.job.step, x.job.role]), [['delegate', 'reviewer'], ['work', 'specialist'], ['review', 'reviewer']]);
  assert.equal(a.calls[1].options.model, 'haiku');
  assert.equal(a.calls[1].options.budget, 1);
  assert.match(a.calls[1].options.system, /Department playbooks/);
  assert.equal(c.row(id).status, 'done');
  assert.equal(out.reason, 'No work is waiting');
  const runs = c.db.prepare('SELECT status, cost_usd FROM runs').all();
  assert.equal(runs.length, 3);
  assert.ok(runs.every((r) => r.status === 'ok' && r.cost_usd === 0.1));
  assert.equal(c.db.prepare('SELECT COUNT(*) AS n FROM worklogs').get().n, 3, 'delegating and reviewing are logged too');
});

test('nothing runs while the schedule is off, and hours are respected', (t) => {
  const c = company(t);
  c.task(c.who('Design', 'mid'));
  const a = actor(c);
  const runner = createRunner(c.db, { execute: a.execute, memory: false });
  assert.equal(runner.tick().reason, 'Schedule is off');
  c.cmd('ceo-schedule', '--enabled', 'on', '--always', 'off', '--days', String((new Date().getDay() + 3) % 7));
  assert.equal(runner.tick().reason, 'Outside working hours');
  assert.equal(a.calls.length, 0);
});

test('spending limits stop new runs', async (t) => {
  const c = company(t);
  for (const w of [c.who('SEO', 'mid', 0), c.who('SEO', 'mid', 1), c.who('Design', 'mid')]) c.task(w);
  const a = actor(c);
  const runner = createRunner(c.db, { execute: a.execute, memory: false });
  c.cmd('ceo-budget', '--runs', '1');
  assert.equal((await runner.runUntilIdle()).reason, 'Daily run limit reached');
  assert.equal(a.calls.length, 1);
  c.cmd('ceo-budget', '--runs', '50', '--daily', '0.15');
  assert.equal((await runner.runUntilIdle()).reason, 'Daily budget reached');
  assert.equal(a.calls.length, 2);
  c.cmd('ceo-budget', '--daily', '100', '--department', 'SEO', '--limit', '0');
  const before = a.calls.length;
  await runner.runUntilIdle();
  assert.ok(a.calls.slice(before).every((x) => x.job.employee.id !== c.who('SEO', 'mid', 1).id), 'a department at its limit does not work');
});

test('an agent that makes no progress is stopped instead of looping', async (t) => {
  const c = company(t);
  const id = c.task(c.who('Design', 'mid')).id;
  const a = actor(c, { work: async () => ({ ok: true, text: 'I did nothing', cost: 0.01 }) });
  const out = await createRunner(c.db, { execute: a.execute, memory: false }).runUntilIdle();
  assert.equal(a.calls.length, 2);
  assert.equal(c.row(id).status, 'blocked');
  assert.match(c.row(id).blocker, /No progress/);
  assert.equal(out.reason, 'No work is waiting');
});

test('an agent that stops halfway, crashes or hits a usage limit leaves a clear record', async (t) => {
  const c = company(t);
  const first = c.task(c.who('Design', 'mid')).id;
  const half = actor(c, { work: async (job) => { c.cmd('start', '--as', job.employee.id, '--task', job.task.id); return { ok: false, text: 'crash' }; } });
  await createRunner(c.db, { execute: half.execute, memory: false }).runUntilIdle();
  assert.equal(c.row(first).status, 'blocked');
  assert.match(c.row(first).blocker, /stopped before submitting/);

  c.task(c.who('SEO', 'mid'));
  const limited = actor(c, { work: async () => ({ ok: false, text: 'Claude usage limit reached' }) });
  const runner = createRunner(c.db, { execute: limited.execute, memory: false });
  const out = await runner.runUntilIdle();
  assert.equal(limited.calls.length, 1);
  assert.match(out.reason, /^Paused until/);

  const thrown = company(t);
  thrown.task(thrown.who('Design', 'mid'));
  const boom = createRunner(thrown.db, { execute: async () => { throw new Error('boom'); }, memory: false });
  await boom.runUntilIdle();
  assert.equal(thrown.db.prepare("SELECT COUNT(*) AS n FROM runs WHERE status = 'running'").get().n, 0);
});

test('code runs unattended only when the CEO allows it', (t) => {
  const c = company(t);
  const project = c.cmd('project-add', '--as', c.cto.id, '--name', 'P', '--repo', home);
  const id = c.task(c.who('Development', 'mid'), 'Code', ['--project', project.id]).id;
  let plan = c.automation.plan();
  assert.equal(plan.jobs.length, 0);
  assert.ok(plan.waiting.some((w) => w.includes(`#${id}`) && /coding is off/.test(w)));
  c.cmd('ceo-options', '--code', 'on');
  plan = c.automation.plan();
  assert.deepEqual([plan.jobs[0].step, plan.jobs[0].role, plan.jobs[0].repo], ['work', 'developer', home]);
});

test('two jobs never share an employee or a code folder', async (t) => {
  const c = company(t);
  c.cmd('ceo-options', '--code', 'on', '--parallel', '3');
  const project = c.cmd('project-add', '--as', c.cto.id, '--name', 'P', '--repo', home);
  c.task(c.who('Development', 'mid'), 'one', ['--project', project.id]);
  const lead = c.who('Development', 'lead');
  c.db.prepare('UPDATE employees SET manager_id = NULL WHERE manager_id = ?').run(lead.id);
  c.task(lead, 'two', ['--project', project.id]);
  c.task(c.who('Design', 'mid'), 'three');
  c.task(c.who('Design', 'mid'), 'four, same person');
  let release;
  const gate = new Promise((r) => { release = r; });
  const runner = createRunner(c.db, { execute: async () => { await gate; return { ok: true, text: '' }; }, memory: false });
  const first = runner.tick({ ignoreSchedule: true });
  assert.deepEqual(first.started.map((s) => s.job.task.title).sort(), ['one', 'three']);
  assert.equal(runner.tick({ ignoreSchedule: true }).started.length, 0);
  assert.equal(c.automation.agents().filter((x) => !x.free).length, 2, 'the CEO can see who is busy');
  release();
  await Promise.all(first.started.map((s) => s.promise));
});

test('departments ask each other for work, and the waiting task resumes', async (t) => {
  const c = company(t);
  const writer = c.who('SEO', 'mid');
  const designer = c.who('Design', 'mid');
  const id = c.task(writer, 'Landing page copy').id;
  assert.throws(() => c.cmd('request', '--as', writer.id, '--department', 'SEO', '--title', 'x', '--details', 'y'), /another department/);
  assert.throws(() => c.cmd('request', '--as', writer.id, '--department', 'HR', '--title', 'x', '--details', 'y'), /no employees/);
  assert.throws(() => c.cmd('request', '--as', designer.id, '--department', 'SEO', '--title', 'x', '--details', 'y', '--task', id), /your own task/);

  let asked = false;
  const a = actor(c, {
    work: async (job) => {
      const me = job.employee.id;
      if (me === writer.id && !asked) {
        asked = true;
        c.cmd('request', '--as', me, '--department', 'Design', '--title', 'Hero image', '--details', 'Accept: svg', '--task', id);
        return { ok: true, text: 'asked design' };
      }
      c.cmd('start', '--as', me, '--task', job.task.id);
      fs.writeFileSync(path.join(taskDir(job.task.id), 'out.md'), 'x');
      c.cmd('submit', '--as', me, '--task', job.task.id, '--file', 'out.md', '--note', 'done');
      return { ok: true, text: 'ok' };
    },
  });
  await createRunner(c.db, { execute: a.execute, memory: false }).runUntilIdle();
  assert.equal(c.row(id).status, 'done');
  const requested = c.db.prepare('SELECT * FROM tasks WHERE requested_for = ?').get(id);
  assert.equal(requested.assignee_id, designer.id);
  assert.equal(requested.assigned_by_id, writer.id);
  assert.equal(requested.status, 'done');
  const order = a.calls.filter((x) => x.job.step === 'work').map((x) => x.job.task.id);
  assert.deepEqual(order, [id, requested.id, id]);
  const seen = c.cmd('task', '--task', id);
  assert.equal(seen.inputs.length, 1);
  assert.match(seen.inputs[0].delivered, /out\.md$/);
});

test('requests cannot multiply or go in circles', (t) => {
  const c = company(t);
  const writer = c.who('SEO', 'mid');
  const id = c.task(writer).id;
  const reset = () => c.db.prepare("UPDATE tasks SET status = 'todo', waiting_on = NULL, blocker = NULL WHERE id = ?").run(id);
  for (let i = 0; i < 3; i++) { c.cmd('request', '--as', writer.id, '--department', 'Design', '--title', `r${i}`, '--details', 'd', '--task', id); reset(); }
  assert.throws(() => c.cmd('request', '--as', writer.id, '--department', 'Design', '--title', 'r4', '--details', 'd', '--task', id), /already made 3/);

  let source = c.task(c.who('SEO', 'mid', 1)).id;
  let thrown = null;
  const departments = ['Design', 'Social Media', 'SEO', 'Design', 'Social Media'];
  for (const department of departments) {
    const owner = c.row(source).assignee_id;
    try { source = c.cmd('request', '--as', owner, '--department', department, '--title', 't', '--details', 'd', '--task', source).request_task; } catch (e) { thrown = e; break; }
  }
  assert.match(String(thrown?.message), /chain of requests is too long/);
});

test('questions follow the reporting line and get answered by the scheduler', async (t) => {
  const c = company(t);
  const lead = c.who('SEO', 'lead');
  const writer = c.who('SEO', 'mid');
  const designer = c.who('Design', 'mid');
  assert.throws(() => c.cmd('ask', '--as', writer.id, '--to', designer.id, '--note', 'q'), /Ask your manager/);
  const question = c.cmd('ask', '--as', lead.id, '--to', writer.id, '--note', 'Status?');
  c.cmd('ask', '--as', writer.id, '--to', lead.id, '--note', 'Which page?');
  assert.throws(() => c.cmd('answer', '--as', designer.id, '--message', question.id, '--note', 'x'), /Only the person/);
  assert.equal(c.cmd('inbox', '--as', writer.id).questions_for_me.length, 1);
  const a = actor(c);
  await createRunner(c.db, { execute: a.execute, memory: false }).runUntilIdle();
  assert.deepEqual(a.calls.map((x) => x.job.step), ['answer', 'answer']);
  assert.equal(c.cmd('inbox', '--as', lead.id).my_answers[0].answer, 'the answer');
  assert.throws(() => c.cmd('answer', '--as', writer.id, '--message', question.id, '--note', 'x'), /already answered/);
});

test('routines create each duty once, and an order is planned by the CTO', async (t) => {
  const c = company(t);
  const social = c.who('Social Media', 'mid');
  c.cmd('ceo-routine', '--title', 'Daily post draft', '--details', 'Accept: one draft', '--assignee', social.id);
  assert.equal(c.automation.runRoutines(), 1);
  assert.equal(c.automation.runRoutines(), 0, 'not twice a day');
  c.db.prepare("UPDATE routines SET last_day = '2000-01-01'").run();
  assert.equal(c.automation.runRoutines(), 0, 'not while the last one is unfinished');
  c.db.prepare("UPDATE tasks SET status = 'done'").run();
  assert.equal(c.automation.runRoutines(), 1);
  c.cmd('ceo-routine-set', '--routine', 1, '--active', 'off');
  c.db.prepare("UPDATE tasks SET status = 'done'").run();
  c.db.prepare("UPDATE routines SET last_day = '2000-01-01'").run();
  assert.equal(c.automation.runRoutines(), 0);

  c.cmd('ceo-order', '--text', 'Make a poster');
  const a = actor(c);
  await createRunner(c.db, { execute: a.execute, memory: false }).runUntilIdle();
  assert.equal(a.calls[0].job.step, 'plan');
  assert.equal(c.db.prepare('SELECT status FROM orders').get().status, 'planned');
  assert.ok(c.db.prepare("SELECT 1 FROM tasks WHERE title = 'Planned from order' AND status = 'done'").get());

  c.cmd('ceo-order', '--text', 'Unclear thing');
  const asks = actor(c, { plan: async () => ({ ok: true, text: 'Which platform?' }) });
  await createRunner(c.db, { execute: asks.execute, memory: false }).runUntilIdle();
  assert.deepEqual({ ...c.db.prepare('SELECT status, result FROM orders ORDER BY id DESC').get() }, { status: 'needs_ceo', result: 'Which platform?' });
  assert.equal(asks.calls.length, 1, 'a question to the CEO is not asked again and again');
});

test('a scheduled agent can only act as itself and never as the CEO', (t) => {
  const c = company(t);
  const writer = c.who('SEO', 'mid');
  const lead = c.who('SEO', 'lead');
  const as = (...args) => run(args.map(String), c.db, { agent: String(writer.id) });
  for (const command of ['ceo-hire', 'ceo-decide', 'ceo-rules', 'ceo-budget', 'ceo-schedule', 'ceo-options', 'ceo-model', 'ceo-order', 'ceo-routine', 'knowledge-set'])
    assert.throws(() => as(command), /Only the CEO/);
  assert.throws(() => as('review', '--as', lead.id, '--task', 1, '--verdict', 'pass', '--note', 'x'), /cannot act as another/);
  assert.ok(as('brief').company);
  assert.ok(as('inbox', '--as', writer.id).me);

  const env = { ...process.env, COMPANY_AGENT: '3', COMPANY_DB: path.join(home, 'agent.db') };
  for (const command of [['ceo-runner', '--action', 'start'], ['ceo-meeting', '--topic', 'x', '--with', '2'], ['dashboard']]) {
    const out = spawnSync(process.execPath, [path.join(__dirname, '..', 'cos.js'), ...command], { env, encoding: 'utf8' });
    assert.equal(out.status, 1);
    assert.match(out.stderr, /Only the CEO/);
  }
});

test('each role gets only the tools it needs', () => {
  const job = (step, repo = null) => toolsFor({ step, repo, employee: { id: 1 } });
  const has = (j, rule) => j.allow.some((a) => a.startsWith(rule));
  for (const j of [job('plan'), job('review'), job('delegate'), job('answer'), job('work'), job('work', '/r'), job('review', '/r'), job('test', '/r')]) {
    assert.ok(has(j, 'Bash(node '), 'every role can use the company tool');
    assert.ok(!j.allow.includes('Bash'), 'no unrestricted shell');
    assert.ok(!has(j, 'Bash(git push'));
  }
  assert.ok(!job('review').tools.includes('Write') && !job('plan').tools.includes('Write') && !job('test', '/r').tools.includes('Write'));
  assert.ok(job('work').tools.includes('WebFetch') && !has(job('work'), 'Bash(npm') && !has(job('work'), 'Bash(git'));
  assert.ok(has(job('work', '/r'), 'Bash(git commit') && !job('work', '/r').tools.includes('WebFetch'));
  assert.ok(!has(job('review', '/r'), 'Bash(git commit'));
  assert.match(promptFor({ step: 'work', employee: { id: 4, name: 'N', level: 'mid' }, repo: null }, { id: 9 }), /employee id 4.*[\s\S]*task #9/);
});

test('an interrupted scheduler recovers', (t) => {
  const c = company(t);
  const writer = c.who('SEO', 'mid');
  const id = c.task(writer).id;
  c.cmd('start', '--as', writer.id, '--task', id);
  c.db.prepare("INSERT INTO runs (started_at, employee_id, task_id, step, status) VALUES (?, ?, ?, 'work', 'running')").run(new Date().toISOString(), writer.id, id);
  createRunner(c.db, { memory: false }).recover();
  assert.equal(c.row(id).status, 'blocked');
  assert.equal(c.db.prepare('SELECT status FROM runs').get().status, 'failed');
});

test('a meeting is a two round discussion with a recorded result', async (t) => {
  const c = company(t);
  const calls = [];
  const ask = async (request) => {
    calls.push(request);
    request.onMeta({ cost: 0.02, input: 5, output: 5 });
    return request.schema.properties.say ? { say: `opinion ${calls.length}` }
      : { notes: 'We talked', decisions: ['Ship SEO first'], actions: ['SEO lead: audit'], disagreements: ['Design wants more time'], questions_for_ceo: [] };
  };
  const seo = c.who('SEO', 'lead');
  const design = c.who('Design', 'mid');
  c.cmd('ceo-model', '--scope', 'department', '--target', 'Design', '--model', 'haiku');
  const hold = (topic, participants) => holdMeeting({ db: c.db, store: c.store, automation: c.automation, ask, topic, participants });
  await assert.rejects(hold('', String(seo.id)), /needs a topic/);
  await assert.rejects(hold('x', String(c.cto.id)), /1 to 5 participants/);
  await assert.rejects(hold('x', '999'), /not found/);
  const out = await hold('What first?', `${seo.id},${design.id},${c.cto.id}`);
  assert.equal(calls.length, 5, 'two opinions, two replies, one summary');
  assert.match(calls[2].prompt, /opinion 1[\s\S]*opinion 2/, 'second round sees the others');
  assert.equal(calls[1].model, 'haiku');
  assert.ok(calls.every((x) => x.web === false));
  const saved = c.db.prepare('SELECT * FROM meetings WHERE id = ?').get(out.meeting);
  assert.match(saved.notes, /Decisions:\n- Ship SEO first/);
  assert.match(saved.notes, /Disagreements/);
  assert.match(saved.notes, /replies: opinion/);
  assert.equal(c.db.prepare("SELECT COUNT(*) AS n FROM runs WHERE step = 'meeting' AND status = 'ok'").get().n, 5);
  c.cmd('ceo-budget', '--daily', '0.05');
  await assert.rejects(hold('again', String(seo.id)), /budget reached/);
});
