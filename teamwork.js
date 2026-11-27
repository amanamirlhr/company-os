'use strict';
// How employees work with each other: requests between departments, questions, and meetings.
const { InputError } = require('./store');
const { createWorkflow } = require('./workflow');

const MAX_REQUESTS_PER_TASK = 3;
const MAX_CHAIN = 3;
const MAX_OPEN_QUESTIONS = 20;

function createTeamwork(db, store) {
  const flow = createWorkflow(db, store);
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const need = (value, what) => {
    const text = String(value ?? '').trim();
    if (!text) throw new InputError(`${what} is required`);
    return text;
  };

  // Any employee can ask another department for work. With --task, their own task waits for it.
  function request(byId, { department, title, details, task }) {
    const by = flow.person(byId);
    const target = one('SELECT * FROM departments WHERE lower(name) = lower(?)', String(department ?? ''));
    if (!target) throw new InputError(`Department not found: ${department}`, 404);
    if (target.id === by.department_id) throw new InputError('Ask your own team through your manager. Requests go to another department');
    const receiver = one(`SELECT e.* FROM employees e WHERE e.department_id = ? AND e.status = 'active'
      ORDER BY CASE e.level WHEN 'lead' THEN 0 WHEN 'hod' THEN 1 ELSE 2 END,
        (SELECT COUNT(*) FROM tasks t WHERE t.assignee_id = e.id AND t.status != 'done'), e.id LIMIT 1`, target.id);
    if (!receiver) throw new InputError(`${target.name} has no employees. Report this to your manager`, 409);

    let source = null;
    let depth = 1;
    if (task !== undefined) {
      source = flow.task(task);
      if (source.assignee_id !== by.id) throw new InputError('You can only make your own task wait', 403);
      if (!['todo', 'in_progress'].includes(source.status)) throw new InputError(`Task #${source.id} is "${source.status}" and cannot wait`, 409);
      if (one('SELECT COUNT(*) AS n FROM tasks WHERE requested_for = ?', source.id).n >= MAX_REQUESTS_PER_TASK)
        throw new InputError(`Task #${source.id} already made ${MAX_REQUESTS_PER_TASK} requests. Block it and tell your manager`, 409);
      // Departments must not keep passing work around in circles.
      for (let up = source; up?.requested_for && depth <= MAX_CHAIN; up = store.get('tasks', up.requested_for)) depth++;
      if (depth > MAX_CHAIN) throw new InputError('This chain of requests is too long. Block the task and tell your manager', 409);
    }
    const made = store.save('tasks', {
      title: need(title, 'Title'), description: need(details, 'Details with acceptance criteria'), assignee_id: receiver.id,
      assigned_by_id: by.id, project_id: source?.project_id ?? null, status: 'todo',
    }, by.name);
    if (source) {
      db.prepare('UPDATE tasks SET requested_for = ? WHERE id = ?').run(source.id, made.id);
      store.save('tasks', { status: 'blocked', blocker: `Waiting for #${made.id} from ${target.name}` }, by.name, source.id);
      db.prepare('UPDATE tasks SET waiting_on = ? WHERE id = ?').run(made.id, source.id);
    }
    return { request_task: made.id, to: receiver.name, department: target.name, your_task_waits: Boolean(source) };
  }

  // Questions go up and down the reporting line; leads and heads may ask anyone.
  function ask(byId, { to, note, task }) {
    const by = flow.person(byId);
    const other = flow.person(to);
    if (by.id === other.id) throw new InputError('You cannot ask yourself');
    const near = other.id === by.manager_id || other.manager_id === by.id;
    if (!(near || ['cto', 'hod', 'lead'].includes(by.level))) throw new InputError('Ask your manager. Only leads, heads and the CTO can ask anyone', 403);
    if (one('SELECT COUNT(*) AS n FROM messages WHERE answer IS NULL').n >= MAX_OPEN_QUESTIONS) throw new InputError('Too many unanswered questions. Wait for answers', 409);
    return store.save('messages', { from_id: by.id, to_id: other.id, body: need(note, 'The question'), task_id: task }, by.name);
  }

  function answer(byId, { message, note }) {
    const by = flow.person(byId);
    const row = store.get('messages', Number(message) || 0);
    if (!row) throw new InputError('Question not found', 404);
    if (row.to_id !== by.id) throw new InputError('Only the person who was asked can answer', 403);
    if (row.answer) throw new InputError('This question is already answered', 409);
    return store.save('messages', { answer: need(note, 'The answer') }, by.name, row.id);
  }

  return { request, ask, answer };
}

module.exports = { createTeamwork };
