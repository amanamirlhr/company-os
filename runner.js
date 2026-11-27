'use strict';
// Keeps the company working during the CEO's chosen hours. Each step is one headless Claude run
// with only the tools its role needs. Deciding what comes next uses no AI.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { openDb } = require('./db');
const { createStore } = require('./store');
const { createAutomation, inWindow } = require('./automation');
const { findClaude } = require('./claude');
const { dbPath, taskDir, workspaceDir } = require('./dbpath');
const { exportMemory } = require('./memory');

const ROOT = __dirname.replace(/\\/g, '/');
const RUN_TIMEOUT_MS = 20 * 60_000;
const MAX_STALLS = 2;
const IDLE_MS = 60_000;

const stateFile = () => path.join(path.dirname(path.resolve(dbPath())), 'runner.json');
const stopFile = () => path.join(path.dirname(path.resolve(dbPath())), 'runner.stop');
const readState = () => { try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch { return null; } };
const writeState = (state) => fs.writeFileSync(stateFile(), JSON.stringify({ ...state, beat: Date.now() }));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
// A heartbeat guards against another program having taken over an old process number.
const isRunning = () => { const s = readState(); return Boolean(s?.pid && Date.now() - s.beat < 90_000 && alive(s.pid)); };

const body = (file) => fs.readFileSync(path.join(__dirname, file), 'utf8').replace(/\r\n/g, '\n');
const roleText = (role) => body(`agents/${role}.md`).replace(/^---\n[\s\S]*?\n---\n/, '').replaceAll('${CLAUDE_PLUGIN_ROOT}', ROOT);

function playbooks() {
  const dir = path.join(__dirname, 'departments');
  return fs.readdirSync(dir).map((f) => body(`departments/${f}`)).join('\n');
}

// Which tools a role gets when nobody is there to answer a permission prompt.
function toolsFor(job) {
  const tool = `node "${ROOT}/cos.js"`;
  const company = [`Bash(${tool} *)`, `Bash(node ${ROOT}/cos.js *)`];
  const read = ['Read', 'Glob', 'Grep'];
  const web = ['WebSearch', 'WebFetch'];
  const gitRead = ['Bash(git log *)', 'Bash(git show *)', 'Bash(git diff *)', 'Bash(git status*)', 'Bash(git rev-parse *)', 'Bash(git branch --show-current*)'];
  const tests = ['Bash(npm test*)', 'Bash(node --test*)'];
  const code = Boolean(job.repo);
  let tools = ['Bash', ...read];
  let allow = [...read, ...company];
  if (job.step === 'work' && code) {
    tools = [...tools, 'Write', 'Edit'];
    allow = [...allow, 'Write', 'Edit', ...gitRead, ...tests, 'Bash(git add *)', 'Bash(git commit *)', 'Bash(git switch *)', 'Bash(git checkout -b *)'];
  } else if (job.step === 'work') {
    tools = [...tools, 'Write', 'Edit', ...web];
    allow = [...allow, 'Write', 'Edit', ...web];
  } else if (code && ['review', 'test'].includes(job.step)) {
    allow = [...allow, ...gitRead, ...tests];
  } else if (job.step === 'review') {
    tools = [...tools, ...web];
    allow = [...allow, ...web];
  }
  return { tools, allow, canEdit: job.step === 'work' };
}

function promptFor(job, task) {
  const e = job.employee;
  const who = `You are employee id ${e.id}, "${e.name}", level ${e.level}.`;
  const tool = `Run the company tool exactly as: node "${ROOT}/cos.js" <command>. Nobody is watching: other commands may be refused, and a refused command must not be worked around.`;
  const jobs = {
    plan: () => `Job: plan this order from the CEO:\n"""\n${job.order.text}\n"""\nCreate the tasks now. If you must ask the CEO something first, create no tasks and reply with the questions only. Do not report merely to repeat your reply.`,
    delegate: () => `Job: delegate task #${task.id} to one member of your team. See them with \`inbox --as ${e.id}\`, then run \`delegate --as ${e.id} --task ${task.id} --assignee <their id>\`. Do only this.`,
    work: () => `Job: do task #${task.id} and submit it.${job.repo ? ` Code folder: ${job.repo}. Work on the branch company/task-${task.requested_for ?? task.id}.` : ''} If you need work from another department first, use \`request --task ${task.id}\` and stop.`,
    review: () => `Job: review task #${task.id} and record your result.`,
    test: () => `Job: test task #${task.id} and record your result.`,
    answer: () => `Job: answer question #${job.message.id}${job.message.task_id ? ` about task #${job.message.task_id}` : ''}: "${job.message.body}". Check the records, then run \`answer --as ${e.id} --message ${job.message.id} --note -\`. Do only this.`,
  };
  const shell = 'You already start in the right folder. Run one plain command per call: no cd, no &&, no pipes, no scripts typed into the shell. Create and edit files with the Write and Edit tools. A quoted heredoc is only for the text of a company tool option.';
  return `${who}\n${tool}\n${shell}\n${jobs[job.step]()}\nEnd with at most three lines saying what you did.`;
}

// One headless Claude run. It reports what it cost.
function runAgent(job, { cwd, addDirs = [], model, budget, system, prompt }) {
  const { tools, allow, canEdit } = toolsFor(job);
  const args = ['-p', '--restricted', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence',
    '--permission-prompts', 'none', '--output-format', 'json', '--system-prompt', system,
    '--tools', tools.join(','), '--allowedTools', ...allow, '--disallowedTools', 'Bash(git push*)'];
  if (canEdit) args.push('--permission-mode', 'acceptEdits');
  if (model && model !== 'default') args.push('--model', model);
  if (budget > 0) args.push('--max-budget-usd', String(budget));
  for (const dir of addDirs) args.push('--add-dir', dir);
  const env = { ...process.env, COMPANY_AGENT: String(job.employee.id), COMPANY_DB: path.resolve(dbPath()), COMPANY_HOME: workspaceDir() };
  delete env.CLAUDECODE;
  delete env.CLAUDE_CODE_ENTRYPOINT;
  return new Promise((resolve) => {
    const child = spawn(findClaude(), args, { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => child.kill(), RUN_TIMEOUT_MS);
    child.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
    child.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, text: `Could not start Claude: ${e.message}` }); });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      let reply = null;
      try { reply = JSON.parse(out); } catch { /* handled below */ }
      const usage = reply?.usage ?? {};
      resolve({
        ok: Boolean(reply && !reply.is_error),
        text: signal ? 'Stopped: it ran too long' : String(reply?.result || reply?.subtype || err || `exit code ${code}`),
        cost: reply?.total_cost_usd ?? 0,
        input: (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
        output: usage.output_tokens ?? 0,
        denied: (reply?.permission_denials ?? []).map((d) => d.tool_input?.command ?? d.tool_name).slice(0, 10),
      });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
  });
}

const LIMITED = /rate.?limit|usage limit|limit reached|overloaded|429|not logged in|authentication|invalid api key|\/login/i;

function createRunner(db, { execute = runAgent, memory = true, say = () => {} } = {}) {
  const store = createStore(db);
  const automation = createAutomation(db, store);
  const busy = new Map(); // key -> promise
  const stalls = new Map();

  const keys = (job) => [`e${job.employee.id}`, job.task ? `t${job.task.id}` : null, job.repo ? `r${path.resolve(job.repo).toLowerCase()}` : null].filter(Boolean);
  const isFree = (job) => keys(job).every((k) => !busy.has(k));

  const progressKey = (job) => {
    if (job.step === 'plan') return db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n;
    if (job.step === 'answer') return store.get('messages', job.message.id)?.answer ?? '';
    const t = store.get('tasks', job.task.id);
    return `${t.status}|${t.assignee_id}|${db.prepare('SELECT COUNT(*) AS n FROM reviews WHERE task_id = ?').get(t.id).n}`;
  };

  async function perform(job) {
    const task = job.task ? store.get('tasks', job.task.id) : null;
    const model = automation.modelFor(job.employee, job.role);
    const before = progressKey(job);
    const began = Date.now();
    const run = Number(db.prepare("INSERT INTO runs (started_at, employee_id, task_id, step, model, status) VALUES (?, ?, ?, ?, ?, 'running')")
      .run(new Date().toISOString(), job.employee.id, task?.id ?? null, job.step, model).lastInsertRowid);
    say(`${job.employee.name}: ${job.step}${task ? ` #${task.id}` : ''} (${model})`);

    let result;
    try {
      let cwd = job.repo;
      if (!cwd) {
        cwd = task ? taskDir(task.id) : path.join(workspaceDir(), 'work', 'planning');
        fs.mkdirSync(cwd, { recursive: true });
      }
      if (job.repo && task) fs.mkdirSync(taskDir(task.id), { recursive: true });
      // The CTO may read the projects' code while planning. Others get the task folder and
      // the folders of work that other departments delivered for this task.
      const folders = job.step === 'plan' ? db.prepare('SELECT repo FROM projects WHERE repo IS NOT NULL').all().map((p) => p.repo)
        : task ? [taskDir(task.id), ...db.prepare('SELECT id FROM tasks WHERE requested_for = ?').all(task.id).map((r) => taskDir(r.id))] : [];
      const addDirs = [...new Set(folders)].filter((p) => p !== cwd && fs.existsSync(p));
      const extra = ['specialist', 'reviewer'].includes(job.role) ? `\n\n## Department playbooks (read yours; you already have them here)\n${playbooks()}` : '';
      result = await execute(job, {
        cwd, addDirs, model, budget: automation.settings().budget.run_usd,
        system: `${roleText(job.role)}${extra}`, prompt: promptFor(job, task),
      });
    } catch (error) {
      result = { ok: false, text: error.message };
    }

    const finished = new Date().toISOString();
    const denied = result.denied?.length ? `\nRefused commands: ${result.denied.join(' | ')}` : '';
    db.prepare('UPDATE runs SET status = ?, finished_at = ?, cost_usd = ?, input_tokens = ?, output_tokens = ?, summary = ? WHERE id = ?')
      .run(result.ok ? 'ok' : 'failed', finished, result.cost ?? 0, result.input ?? 0, result.output ?? 0, `${result.text}${denied}`.slice(0, 4000), run);

    // Reviews and tests count as work time too (the author's time is recorded when they submit).
    if (['review', 'test', 'delegate'].includes(job.step) && result.ok) {
      store.save('worklogs', { employee_id: job.employee.id, task_id: task.id, minutes: Math.max(1, Math.round((Date.now() - began) / 60000)), note: `${job.step} (measured)` }, 'Scheduler');
    }

    if (!result.ok && LIMITED.test(result.text)) {
      automation.pause(new Date(Date.now() + 30 * 60_000).toISOString());
      store.log('Scheduler', `Paused for 30 minutes: ${result.text.slice(0, 200)}`);
    }

    const moved = progressKey(job) !== before;
    if (job.step === 'plan') {
      if (moved) db.prepare("UPDATE orders SET status = 'planned', result = ? WHERE id = ?").run(result.text.slice(0, 4000), job.order.id);
      else db.prepare("UPDATE orders SET status = ?, result = ? WHERE id = ?").run(result.ok ? 'needs_ceo' : 'failed', result.text.slice(0, 4000), job.order.id);
    }
    if (task) {
      const now = store.get('tasks', task.id);
      if (job.step === 'work' && now.status === 'in_progress') {
        store.save('tasks', { status: 'blocked', blocker: `The agent stopped before submitting. ${result.text}`.slice(0, 1500) }, 'Scheduler', task.id);
      } else if (!moved) {
        // The same step failing again and again would only spend money.
        const key = `${task.id}:${job.step}`;
        stalls.set(key, (stalls.get(key) ?? 0) + 1);
        if (stalls.get(key) >= MAX_STALLS && now.status !== 'blocked') {
          store.save('tasks', { status: 'blocked', blocker: `No progress after ${MAX_STALLS} tries at "${job.step}". ${result.text}`.slice(0, 1500) }, 'Scheduler', task.id);
          stalls.delete(key);
        }
      } else stalls.delete(`${task.id}:${job.step}`);
    } else if (job.step === 'answer' && !moved) {
      db.prepare("UPDATE messages SET answer = ? WHERE id = ?").run(`(No answer: the agent could not reply. ${result.text})`.slice(0, 1000), job.message.id);
    }
    if (memory) { try { exportMemory(db); } catch (error) { say(error.message); } }
    return { job, result, moved };
  }

  // Starts as many jobs as the limits allow. Returns what was started and why nothing else was.
  function tick({ ignoreSchedule = false } = {}) {
    const s = automation.settings();
    const idle = (reason) => ({ started: [], reason, waiting: [] });
    if (!ignoreSchedule && !inWindow(s.schedule)) return idle(s.schedule.enabled ? 'Outside working hours' : 'Schedule is off');
    if (s.paused_until && Date.parse(s.paused_until) > Date.now()) return idle(`Paused until ${s.paused_until}`);
    automation.release();
    automation.runRoutines();
    const { jobs, waiting } = automation.plan();
    const started = [];
    let reason = jobs.length ? null : 'No work is waiting';
    for (const job of jobs) {
      if (new Set(busy.values()).size >= s.parallel) break;
      if (!isFree(job)) continue;
      const limit = automation.limitReached(job.employee);
      if (limit) { reason = limit; continue; }
      const mine = keys(job);
      const promise = perform(job).catch((error) => { say(error.stack); }).finally(() => mine.forEach((k) => busy.delete(k)));
      mine.forEach((k) => busy.set(k, promise));
      started.push({ job, promise });
    }
    return { started, reason: started.length ? null : reason, waiting };
  }

  // Runs until there is nothing more to do, a limit is hit, or maxSteps steps have run.
  async function runUntilIdle({ maxSteps = 20, ignoreSchedule = true } = {}) {
    const done = [];
    for (;;) {
      if (done.length >= maxSteps) return { done, reason: 'Step limit reached' };
      const t = tick({ ignoreSchedule });
      if (!t.started.length && !busy.size) return { done, reason: t.reason ?? 'No work is waiting', waiting: t.waiting };
      const outcomes = await Promise.all(t.started.map((s) => s.promise));
      if (!t.started.length) await Promise.race(busy.values());
      done.push(...outcomes.filter(Boolean));
    }
  }

  // Marks runs left behind by a crash or a stop.
  function recover() {
    const left = db.prepare("SELECT * FROM runs WHERE status = 'running'").all();
    for (const run of left) {
      db.prepare("UPDATE runs SET status = 'failed', finished_at = ?, summary = 'Interrupted' WHERE id = ?").run(new Date().toISOString(), run.id);
      const t = run.task_id ? store.get('tasks', run.task_id) : null;
      if (t?.status === 'in_progress') store.save('tasks', { status: 'blocked', blocker: 'The scheduler stopped while this was being worked on. Unblock to retry.' }, 'Scheduler', t.id);
    }
  }

  return { tick, runUntilIdle, recover, automation, busy };
}

async function main(argv) {
  const once = argv.includes('--once');
  if (isRunning()) throw new Error('The scheduler is already running');
  fs.mkdirSync(path.dirname(stateFile()), { recursive: true });
  fs.rmSync(stopFile(), { force: true });
  const db = openDb(dbPath());
  const say = (line) => fs.appendFileSync(path.join(path.dirname(path.resolve(dbPath())), 'runner.log'), `${new Date().toISOString()} ${line}\n`);
  let status = 'starting';
  const beat = () => writeState({ pid: process.pid, status });
  beat();
  const heart = setInterval(beat, 10_000);
  const runner = createRunner(db, { say });
  runner.recover();
  try {
    if (once) {
      status = 'working';
      const out = await runner.runUntilIdle({ maxSteps: 30 });
      say(`Finished: ${out.done.length} step(s). ${out.reason}`);
      return;
    }
    while (!fs.existsSync(stopFile())) {
      const t = runner.tick();
      status = runner.busy.size ? 'working' : `idle: ${t.reason ?? 'waiting'}`;
      beat();
      // Wake early when a job finishes so the next step starts promptly.
      await Promise.race([new Promise((r) => { setTimeout(r, runner.busy.size ? 5000 : IDLE_MS / 4); }), ...runner.busy.values()]);
    }
    status = 'stopping';
    await Promise.all(runner.busy.values());
  } finally {
    clearInterval(heart);
    fs.rmSync(stateFile(), { force: true });
    fs.rmSync(stopFile(), { force: true });
    db.close();
  }
}

// Start or stop the background scheduler from chat or the dashboard.
async function control(action = 'status') {
  if (action === 'status') {
    const s = readState();
    return { running: isRunning(), status: isRunning() ? s.status : 'stopped' };
  }
  if (action === 'stop') {
    if (!isRunning()) return { running: false, note: 'It was not running' };
    fs.writeFileSync(stopFile(), 'stop');
    return { stopping: true, note: 'It starts no new work and stops after the current step finishes' };
  }
  if (!['start', 'once'].includes(action)) throw new Error('Action must be start, once, stop or status');
  if (isRunning()) return { running: true, note: 'It is already running' };
  const child = spawn(process.execPath, [__filename, ...(action === 'once' ? ['--once'] : [])], { detached: true, stdio: 'ignore', windowsHide: true, env: process.env });
  child.unref();
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => { setTimeout(r, 200); });
    if (isRunning()) return { running: true, note: action === 'once' ? 'Working through the waiting tasks once' : 'Running. It works only inside the scheduled hours' };
    if (child.exitCode !== null) break;
  }
  if (action === 'once' && child.exitCode === 0) return { running: false, note: 'There was nothing to do' };
  throw new Error('The scheduler did not start. See runner.log next to the database');
}

if (require.main === module) main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exitCode = 1; });

module.exports = { createRunner, control, toolsFor, promptFor, runAgent, isRunning };
