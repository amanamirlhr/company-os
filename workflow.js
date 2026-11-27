'use strict';
// The rules agents must follow. They are enforced here, not only written in agent instructions.
// Development: developer submits a commit → their lead reviews the code → QA tests → done.
// Every other department: employee submits a file → someone above them reviews it → done.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { taskDir } = require('./dbpath');
const { InputError } = require('./store');

const MAX_FAILS = 3;

function createWorkflow(db, store) {
  const need = (table, id, what) => {
    const row = Number.isInteger(Number(id)) ? store.get(table, Number(id)) : null;
    if (!row) throw new InputError(`${what} not found: ${id ?? '(missing)'}`, 404);
    return row;
  };
  const person = (id) => {
    const e = need('employees', id, 'Employee');
    if (e.status !== 'active') throw new InputError(`${e.name} is inactive`);
    return e;
  };
  const task = (id) => need('tasks', id, 'Task');
  const words = (value, what) => {
    const text = String(value ?? '').trim();
    if (!text) throw new InputError(`${what} is required`);
    return text;
  };
  const departmentName = (e) => (e.department_id ? store.get('departments', e.department_id)?.name : null);

  // True when `boss` is somewhere above `employee` in the reporting line.
  function isAbove(boss, employee) {
    const seen = new Set();
    for (let m = employee.manager_id; m && !seen.has(m); m = store.get('employees', m)?.manager_id) {
      if (m === boss.id) return true;
      seen.add(m);
    }
    return false;
  }

  const expect = (t, status) => {
    if (t.status !== status) throw new InputError(`Task #${t.id} is "${t.status}", it must be "${status}" for this step`, 409);
  };

  const failures = (taskId) =>
    db.prepare("SELECT COUNT(*) AS n FROM reviews WHERE task_id = ? AND verdict = 'fail'").get(taskId).n;

  const repoOf = (t) => (t.project_id ? store.get('projects', t.project_id)?.repo : null);

  function realCommit(t, commit) {
    const hash = words(commit, 'Git commit');
    if (!/^[0-9a-f]{7,40}$/i.test(hash)) throw new InputError('Commit must be a git commit hash');
    const repo = repoOf(t);
    if (!repo) throw new InputError('Set the code folder on this task\'s project first');
    try {
      return execFileSync('git', ['-C', repo, 'rev-parse', '--verify', `${hash}^{commit}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
      throw new InputError(`Commit ${hash} does not exist in ${repo}`);
    }
  }

  const writesCode = (employee) => departmentName(employee) === 'Development';

  // Non-code work is delivered as a non-empty file inside the task's own folder.
  function realFile(t, file) {
    const folder = taskDir(t.id);
    const full = path.resolve(folder, words(file, 'Delivered file (--file)'));
    let target;
    try { target = fs.realpathSync(full); } catch { throw new InputError(`File not found: ${full}`); }
    const inside = path.relative(fs.realpathSync(folder), target);
    if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) throw new InputError(`The file must be inside ${folder}`);
    const info = fs.statSync(target);
    if (!info.isFile() || !info.size) throw new InputError('The delivered file is empty');
    return target;
  }

  const latestSubmission = (taskId) =>
    db.prepare("SELECT commit_ref FROM reviews WHERE task_id = ? AND stage = 'submitted' ORDER BY id DESC LIMIT 1").get(taskId)?.commit_ref ?? null;

  function addTask(byId, input) {
    const by = person(byId);
    if (!['cto', 'hod', 'lead'].includes(by.level)) throw new InputError('Only the CTO, a HOD or a lead can assign tasks', 403);
    const assignee = person(input.assignee_id);
    // Inside your own team you assign directly; another department is asked through its HOD or lead.
    const crossDepartment = assignee.department_id !== by.department_id && ['hod', 'lead'].includes(assignee.level);
    if (!(by.level === 'cto' || isAbove(by, assignee) || crossDepartment))
      throw new InputError(`${by.name} cannot assign work to ${assignee.name}. Use your own team, or another department's HOD or lead`, 403);
    words(input.description, 'Task details with acceptance criteria');
    return store.save('tasks', { ...input, status: 'todo', assigned_by_id: by.id }, by.name);
  }

  // A lead who received a task hands it to someone in their own team.
  function delegate(byId, taskId, assigneeId) {
    const by = person(byId);
    const t = task(taskId);
    const assignee = person(assigneeId);
    expect(t, 'todo');
    const owner = t.assignee_id ? store.get('employees', t.assignee_id) : null;
    if (!(by.level === 'cto' || owner?.id === by.id || (owner && isAbove(by, owner))))
      throw new InputError('You can only delegate your own or your team\'s tasks', 403);
    if (!(by.level === 'cto' || isAbove(by, assignee))) throw new InputError(`${assignee.name} is not in your team`, 403);
    return store.save('tasks', { assignee_id: assignee.id, department_id: assignee.department_id }, by.name, t.id);
  }

  function start(byId, taskId) {
    const by = person(byId);
    const t = task(taskId);
    if (t.assignee_id !== by.id) throw new InputError('Only the assigned employee can start this task', 403);
    expect(t, 'todo');
    const busy = db.prepare("SELECT id FROM tasks WHERE assignee_id = ? AND status = 'in_progress'").get(by.id);
    if (busy) throw new InputError(`${by.name} is already working on task #${busy.id}`, 409);
    if (by.level === 'cto') throw new InputError('The CTO plans and reviews. Assign the work to a department');
    if (!writesCode(by)) fs.mkdirSync(taskDir(t.id), { recursive: true });
    store.save('tasks', { status: 'in_progress' }, by.name, t.id);
    db.prepare('UPDATE tasks SET started_at = ? WHERE id = ?').run(new Date().toISOString(), t.id);
    return { ...store.get('tasks', t.id), work_dir: taskDir(t.id) };
  }

  function submit(byId, taskId, { note, commit, file }) {
    const by = person(byId);
    const t = task(taskId);
    if (t.assignee_id !== by.id) throw new InputError('Only the assigned employee can submit this task', 403);
    expect(t, 'in_progress');
    const text = words(note, 'A note about what was done');
    const delivered = writesCode(by) ? realCommit(t, commit) : realFile(t, file);
    // Work time is measured from start to submit, never typed in by the agent.
    const minutes = Math.min(1440, Math.max(1, Math.round((Date.now() - Date.parse(t.started_at ?? t.updated_at)) / 60000)));
    store.save('reviews', { task_id: t.id, by_id: by.id, stage: 'submitted', verdict: 'pass', note: text, commit_ref: delivered }, by.name);
    store.save('worklogs', { employee_id: by.id, task_id: t.id, minutes, note: text }, by.name);
    return store.save('tasks', { status: 'review', blocker: null }, by.name, t.id);
  }

  function judge(stage, from, passTo, by, t, { verdict, note }) {
    expect(t, from);
    if (!['pass', 'fail'].includes(verdict)) throw new InputError('Verdict must be pass or fail');
    if (t.assignee_id === by.id) throw new InputError('Nobody can approve their own work', 403);
    store.save('reviews', { task_id: t.id, by_id: by.id, stage, verdict, note: words(note, 'Notes and evidence'), commit_ref: latestSubmission(t.id) }, by.name);
    const count = failures(t.id);
    // After repeated failures the task stops, so agents cannot loop forever.
    const stuck = verdict === 'fail' && count >= MAX_FAILS;
    const change = verdict === 'pass' ? { status: passTo, blocker: null }
      : stuck ? { status: 'blocked', blocker: `Failed ${count} times. Escalate to the CTO and CEO. Last feedback: ${note}`.slice(0, 2000) }
        : { status: 'todo', blocker: null };
    return { task: store.save('tasks', change, by.name, t.id), failures: count, escalate: stuck };
  }

  // Code goes on to QA after review. Other work is finished once its review passes.
  function review(byId, taskId, result) {
    const by = person(byId);
    const t = task(taskId);
    const author = person(t.assignee_id);
    if (!isAbove(by, author)) throw new InputError('Review must come from the author\'s lead, HOD or CTO', 403);
    return writesCode(author)
      ? judge('code_review', 'review', 'testing', by, t, result)
      : judge('review', 'review', 'done', by, t, result);
  }

  function qaTest(byId, taskId, result) {
    const by = person(byId);
    if (departmentName(by) !== 'QA') throw new InputError('Only the QA department can test a task', 403);
    return judge('qa', 'testing', 'done', by, task(taskId), result);
  }

  function block(byId, taskId, reason) {
    const by = person(byId);
    const t = task(taskId);
    const owner = t.assignee_id ? store.get('employees', t.assignee_id) : null;
    if (!(by.level === 'cto' || owner?.id === by.id || (owner && isAbove(by, owner))))
      throw new InputError('Only the assignee or someone above them can block this task', 403);
    if (t.status === 'done') throw new InputError('This task is already done', 409);
    return store.save('tasks', { status: 'blocked', blocker: words(reason, 'Reason') }, by.name, t.id);
  }

  function unblock(byId, taskId) {
    const by = person(byId);
    const t = task(taskId);
    expect(t, 'blocked');
    const owner = t.assignee_id ? store.get('employees', t.assignee_id) : null;
    if (!(['cto', 'hod', 'lead'].includes(by.level) && (by.level === 'cto' || owner?.id === by.id || (owner && isAbove(by, owner)))))
      throw new InputError('Only the CTO or the assignee\'s HOD or lead can unblock a task', 403);
    return store.save('tasks', { status: 'todo', blocker: null }, by.name, t.id);
  }

  return { addTask, delegate, start, submit, review, qaTest, block, unblock, person, task, latestSubmission, writesCode };
}

module.exports = { createWorkflow, MAX_FAILS };
