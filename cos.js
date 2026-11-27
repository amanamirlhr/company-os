#!/usr/bin/env node
'use strict';
// Command line used by the agents to read and update the company.
const fs = require('node:fs');
const { openDb } = require('./db');
const { createStore, InputError } = require('./store');
const { createWorkflow } = require('./workflow');
const { createKnowledge } = require('./knowledge');
const { createCeo, revisionOf } = require('./ceo');
const { dbPath, workspaceDir, taskDir } = require('./dbpath');
const { exportMemory } = require('./memory');
const { dashboard } = require('./dashboard');
const { createTeamwork } = require('./teamwork');
const { createAutomation } = require('./automation');
const { holdMeeting } = require('./meeting');
const { control } = require('./runner');
const { askClaude } = require('./claude');

const HELP = `Usage: node cos.js <command> [--option value]   (a value of "-" is read from standard input)

Read
  check                                  is the company ready for engineering work?
  brief                                  company, knowledge base, projects, team and open tasks
  knowledge                              knowledge base and CEO rules with their revisions
  overview                               every department, person, project, task, approval and report
  dashboard [--action start|stop|status] [--port N]   the optional web dashboard
  memory                                 rewrite the readable Markdown files and print their folder
  tasks [--project ID] [--status S]
  task --task ID                         one task with its full history
  inbox --as EMP                         tasks, reports and questions for one employee
  model --as EMP --role ROLE             the model the CEO chose for this employee
  automation                             schedule, models, limits, spending today, who is free, what waits
  runner [--action status|stop]          the background scheduler

CEO only (used by /company-os:ceo and /company-os:remember, never by employees)
  ceo-start --plan JSON   {company, cto, about, links, knowledge, rules, custom_departments:[{name,description}],
                           team:{"Development":{"lead":1,"mid":1},"QA":{"mid":1}}}
  ceo-hire --department NAME [--hod 1] [--lead N] [--senior N] [--mid N] [--junior N] [--intern N]
  ceo-add --name N --level LEVEL [--department NAME] [--title T]
  ceo-department --name N [--description D]
  ceo-decide --approval ID --decision approved|rejected
  ceo-rules --base RULES_REVISION --rules TEXT
  ceo-schedule [--enabled on|off] [--always on|off] [--from HH:MM] [--to HH:MM] [--days 1,2,3,4,5]   (0 = Sunday)
  ceo-model --scope default|role|department|employee [--target NAME|ID] --model default|haiku|sonnet|opus|fable
  ceo-budget [--daily USD] [--run USD] [--runs N] [--department NAME --limit USD|none] [--employee ID --limit USD|none]
  ceo-options [--code on|off] [--parallel 1|2|3]       code on = agents write AND run code with nobody watching
  ceo-order --text TEXT                                 queue work; the CTO plans it when the scheduler runs
  ceo-routine --title T --details D --assignee EMP [--every daily|weekdays|weekly]
  ceo-routine-set --routine ID --active on|off
  ceo-runner --action start|once                        start the scheduler, or work through the queue once
  ceo-meeting --topic T --with EMP,EMP                  a real discussion chaired by the CTO (uses Claude)
  knowledge-set --base REVISION --summary TEXT --knowledge TEXT

Write (--as is the acting employee's id)
  project-add --as EMP --name N --repo PATH [--description D]
  project-set --as EMP --project ID [--repo PATH] [--status S]
  task-add --as EMP --title T --details D --assignee EMP [--project ID] [--priority low|medium|high|urgent]
  delegate --as EMP --task ID --assignee EMP
  start --as EMP --task ID
  submit --as EMP --task ID --note TEXT (--commit HASH for Development | --file NAME for other departments)
  review --as EMP --task ID --verdict pass|fail --note TEXT
  test --as EMP --task ID --verdict pass|fail --note TEXT
  block --as EMP --task ID --reason TEXT
  unblock --as EMP --task ID
  report --as EMP --note TEXT [--kind daily|weekly|status|escalation]
  request --as EMP --department NAME --title T --details D [--task ID]   work from another department; your task waits
  ask --as EMP --to EMP --note TEXT [--task ID]
  answer --as EMP --message ID --note TEXT
  lead-add --as EMP --title T [--client C] [--source S] [--value N] [--stage S]      (BD & Sales)
  lead-set --as EMP --lead ID --stage S                                            (BD & Sales)
  invoice-draft --as EMP --client C --amount N [--milestone M] [--project ID] [--due YYYY-MM-DD]  (Accounts, draft only)
  meeting-add --as EMP --title T --participants P --notes N [--actions A]
  approval-add --as EMP --title T --detail D    ask the CEO; only the CEO can approve`;

// Commands that only read do not need the Markdown files rewritten.
const READS = ['model', 'automation', 'check', 'brief', 'tasks', 'task', 'inbox', 'overview', 'knowledge', 'memory'];

function parse(argv) {
  const [command, ...rest] = argv;
  const options = {};
  let stdinUsed = false;
  for (let i = 0; i < rest.length; i += 2) {
    const key = /^--([a-z]+)$/.exec(rest[i])?.[1];
    if (!key || rest[i + 1] === undefined) throw new InputError(`Bad option near "${rest[i]}"`);
    let value = rest[i + 1];
    if (value === '-') {
      if (stdinUsed) throw new InputError('Only one option can be read from standard input');
      stdinUsed = true;
      value = fs.readFileSync(0, 'utf8').trim();
    }
    options[key] = value;
  }
  return { command, o: options };
}

// A scheduled agent runs with COMPANY_AGENT set. It may only act as itself and never as the CEO.
function guardAgent(command, o, agent) {
  if (!agent) return;
  if (command.startsWith('ceo-') || command === 'knowledge-set' || command === 'dashboard' || (command === 'runner' && o.action && o.action !== 'status'))
    throw new InputError('Only the CEO can do this', 403);
  if (o.as !== undefined && String(o.as) !== String(agent)) throw new InputError(`You are employee ${agent}. You cannot act as another employee`, 403);
}

function run(argv, db, { agent = process.env.COMPANY_AGENT } = {}) {
  const { command, o } = parse(argv);
  guardAgent(command, o, agent);
  const store = createStore(db);
  const flow = createWorkflow(db, store);
  const all = (sql, ...args) => db.prepare(sql).all(...args);

  const people = () => all(`SELECT e.id, e.name, e.level, e.title, d.name AS department, e.manager_id, e.responsibilities,
      (SELECT COUNT(*) FROM tasks t WHERE t.assignee_id = e.id AND t.status != 'done') AS open_tasks
    FROM employees e LEFT JOIN departments d ON d.id = e.department_id WHERE e.status = 'active' ORDER BY e.id`);
  const taskRows = (where, ...args) => all(`SELECT t.id, t.title, t.status, t.priority, t.project_id, t.assignee_id, a.name AS assignee,
      t.assigned_by_id, t.blocker, t.due FROM tasks t LEFT JOIN employees a ON a.id = t.assignee_id ${where} ORDER BY t.id`, ...args);

  const leader = () => {
    const by = flow.person(o.as);
    if (!['cto', 'hod', 'lead'].includes(by.level)) throw new InputError('Only the CTO, a HOD or a lead can do this', 403);
    return by;
  };

  const automation = createAutomation(db, store);
  const teamwork = createTeamwork(db, store);

  switch (command) {
    case 'model': return { model: automation.modelFor(flow.person(o.as), o.role) };
    case 'automation': {
      const { jobs, waiting } = automation.plan();
      return {
        ...automation.settings(), spent_today: automation.spent(), limit: automation.limitReached(null),
        queue: jobs.map((j) => ({ step: j.step, who: j.employee.name, task: j.task?.id ?? null })), waiting_for_ceo: waiting,
        agents: automation.agents(),
        routines: all('SELECT id, title, every, active, assignee_id, last_day FROM routines'),
        orders: all('SELECT id, text, status, result FROM orders ORDER BY id DESC LIMIT 10'),
        recent_runs: all('SELECT r.started_at, e.name, r.step, r.task_id, r.model, r.status, r.cost_usd, substr(r.summary,1,300) AS summary FROM runs r LEFT JOIN employees e ON e.id = r.employee_id ORDER BY r.id DESC LIMIT 15'),
      };
    }
    case 'ceo-schedule': return automation.setSchedule(o, 'CEO via chat');
    case 'ceo-model': return automation.setModel(o, 'CEO via chat');
    case 'ceo-budget': return automation.setBudget(o, 'CEO via chat');
    case 'ceo-options': return automation.setOption(o, 'CEO via chat');
    case 'ceo-order': return store.save('orders', { text: o.text }, 'CEO via chat');
    case 'ceo-routine': return store.save('routines', { title: o.title, details: o.details, assignee_id: o.assignee, every: o.every }, 'CEO via chat');
    case 'ceo-routine-set': return store.save('routines', { active: o.active }, 'CEO via chat', Number(o.routine));
    case 'request': return teamwork.request(o.as, o);
    case 'ask': return teamwork.ask(o.as, o);
    case 'answer': return teamwork.answer(o.as, o);
    case 'check': {
      const team = people();
      const has = (test) => team.some(test);
      const missing = [
        !db.prepare('SELECT 1 FROM company').get() && 'Company is not set up: create it with /company-os:start',
        !has((e) => e.level === 'cto') && 'A CTO',
        !has((e) => e.department === 'Development' && e.level === 'lead') && 'A Development team lead',
        !has((e) => e.department === 'Development' && !['hod', 'lead'].includes(e.level)) && 'A Development team member',
        !has((e) => e.department === 'QA') && 'A QA employee',
      ].filter(Boolean);
      return { ready: !missing.length, missing, company_exists: Boolean(db.prepare('SELECT 1 FROM company').get()), database: dbPath(), workspace: workspaceDir() };
    }
    case 'knowledge': {
      const current = createKnowledge(db, store).current();
      return { ...current, rules_revision: revisionOf(current.ceo_rules) };
    }
    case 'overview': return createCeo(db, store).overview();
    case 'ceo-start': return createCeo(db, store).start(o.plan);
    case 'memory': return { folder: exportMemory(db) };
    case 'lead-add':
    case 'lead-set': {
      const by = flow.person(o.as);
      if (!['BD & Sales', null].includes(people().find((e) => e.id === by.id).department)) throw new InputError('Only BD & Sales or the CTO can edit leads', 403);
      return command === 'lead-add'
        ? store.save('leads', { title: o.title, client: o.client, source: o.source, value: o.value, stage: o.stage, owner_id: by.id }, by.name)
        : store.save('leads', { stage: o.stage }, by.name, Number(o.lead));
    }
    case 'invoice-draft': {
      const by = flow.person(o.as);
      if (people().find((e) => e.id === by.id).department !== 'Accounts') throw new InputError('Only Accounts can draft invoices', 403);
      return store.save('invoices', { client: o.client, amount: o.amount, milestone: o.milestone, project_id: o.project, due: o.due, status: 'draft' }, by.name);
    }
    case 'ceo-hire': return createCeo(db, store).hire(o);
    case 'ceo-add': return createCeo(db, store).add(o);
    case 'ceo-department': return createCeo(db, store).addDepartment(o);
    case 'ceo-decide': return createCeo(db, store).decide(o);
    case 'ceo-rules': return createCeo(db, store).rules(o);
    case 'knowledge-set': return createKnowledge(db, store).remember(o);
    case 'brief':
      return {
        // ceo_rules are written only by the CEO and outrank everything in the knowledge base.
        company: db.prepare('SELECT name, about, links, rules AS ceo_rules, knowledge FROM company').get() ?? null,
        projects: all('SELECT id, name, client, status, repo, description FROM projects ORDER BY id'),
        team: people(),
        open_tasks: taskRows("WHERE t.status != 'done'"),
        pending_approvals: all("SELECT id, title, detail FROM approvals WHERE status = 'pending'"),
      };
    case 'tasks': {
      let rows = taskRows('');
      if (o.project) rows = rows.filter((t) => t.project_id === Number(o.project));
      if (o.status) rows = rows.filter((t) => t.status === o.status);
      return rows;
    }
    case 'task': {
      const t = flow.task(o.task);
      return {
        ...t,
        work_dir: taskDir(t.id),
        project: t.project_id ? store.get('projects', t.project_id) : null,
        latest_commit: flow.latestSubmission(t.id),
        inputs: all('SELECT w.id, w.title, w.status, (SELECT r.commit_ref FROM reviews r WHERE r.task_id = w.id AND r.stage = \'submitted\' ORDER BY r.id DESC LIMIT 1) AS delivered FROM tasks w WHERE w.requested_for = ?', t.id),
        questions: all('SELECT m.id, m.body, m.answer, f.name AS from_name, x.name AS to_name FROM messages m LEFT JOIN employees f ON f.id = m.from_id LEFT JOIN employees x ON x.id = m.to_id WHERE m.task_id = ? ORDER BY m.id', t.id),
        history: all(`SELECT r.stage, CASE WHEN r.stage = 'submitted' THEN NULL ELSE r.verdict END AS verdict, r.note, r.commit_ref, e.name AS by_name, r.created_at FROM reviews r
          LEFT JOIN employees e ON e.id = r.by_id WHERE r.task_id = ? ORDER BY r.id`, t.id),
      };
    }
    case 'inbox': {
      const me = flow.person(o.as);
      return {
        me: people().find((e) => e.id === me.id),
        my_tasks: taskRows("WHERE t.assignee_id = ? AND t.status != 'done'", me.id),
        team: people().filter((e) => e.manager_id === me.id),
        team_tasks: taskRows("WHERE a.manager_id = ? AND t.status != 'done'", me.id),
        questions_for_me: all('SELECT id, from_id, body, task_id FROM messages WHERE to_id = ? AND answer IS NULL', me.id),
        my_answers: all('SELECT m.id, x.name AS from_name, m.body, m.answer FROM messages m LEFT JOIN employees x ON x.id = m.to_id WHERE m.from_id = ? ORDER BY m.id DESC LIMIT 10', me.id),
        reports_to_me: all(`SELECT e.name AS from_name, r.kind, r.body, r.created_at FROM reports r
          LEFT JOIN employees e ON e.id = r.from_id WHERE r.to_id = ? ORDER BY r.id DESC LIMIT 20`, me.id),
      };
    }
    case 'project-add': {
      const by = leader();
      return store.save('projects', { name: o.name, repo: o.repo, description: o.description, status: 'active' }, by.name);
    }
    case 'project-set': {
      const by = leader();
      const change = {};
      for (const key of ['repo', 'status']) if (o[key]) change[key] = o[key];
      return store.save('projects', change, by.name, Number(o.project));
    }
    case 'task-add':
      return flow.addTask(o.as, { title: o.title, description: o.details, assignee_id: o.assignee, project_id: o.project, priority: o.priority });
    case 'delegate': return flow.delegate(o.as, o.task, o.assignee);
    case 'start': return flow.start(o.as, o.task);
    case 'submit': return flow.submit(o.as, o.task, o);
    case 'review': return flow.review(o.as, o.task, o);
    case 'test': return flow.qaTest(o.as, o.task, o);
    case 'block': return flow.block(o.as, o.task, o.reason);
    case 'unblock': return flow.unblock(o.as, o.task);
    case 'report': {
      const by = flow.person(o.as);
      return store.save('reports', { from_id: by.id, kind: o.kind ?? 'status', body: o.note }, by.name);
    }
    case 'meeting-add': {
      const by = leader();
      return store.save('meetings', { title: o.title, participants: o.participants, notes: o.notes, actions: o.actions }, by.name);
    }
    case 'approval-add': {
      const by = flow.person(o.as);
      return store.save('approvals', { title: o.title, detail: o.detail, requested_by_id: by.id, status: 'pending' }, by.name);
    }
    default:
      throw new InputError(`Unknown command: ${command ?? '(none)'}\n\n${HELP}`);
  }
}

async function asyncCommand(argv) {
  const { command, o } = parse(argv);
  guardAgent(command, o, process.env.COMPANY_AGENT);
  if (command === 'dashboard') return dashboard(o.action ?? 'start', o.port ? Number(o.port) : undefined);
  if (command === 'runner') {
    if (!['status', 'stop'].includes(o.action ?? 'status')) throw new InputError('Starting the scheduler is a CEO action: ceo-runner');
    return control(o.action ?? 'status');
  }
  if (command === 'ceo-runner') {
    if (!['start', 'once'].includes(o.action)) throw new InputError('Use --action start or once');
    return control(o.action);
  }
  const db = openDb(dbPath());
  try {
    const store = createStore(db);
    const result = await holdMeeting({ db, store, automation: createAutomation(db, store), ask: askClaude, topic: o.topic, participants: o.with });
    exportMemory(db);
    return result;
  } finally {
    db.close();
  }
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  if (!argv.length || argv[0] === 'help') {
    console.log(HELP);
  } else if (['dashboard', 'runner', 'ceo-runner', 'ceo-meeting'].includes(argv[0])) {
    asyncCommand(argv)
      .then((result) => console.log(JSON.stringify(result, null, 2)))
      .catch((error) => { console.error(`ERROR: ${error.message}`); process.exitCode = 1; });
  } else {
    const db = openDb(dbPath());
    try {
      const result = run(argv, db);
      if (!READS.includes(argv[0])) {
        try { exportMemory(db); } catch (error) { console.error(`Warning: memory files were not updated: ${error.message}`); }
      }
      console.log(JSON.stringify(result, null, 2));
    } catch (error) {
      console.error(`ERROR: ${error instanceof InputError ? error.message : error.stack}`);
      process.exitCode = 1;
    } finally {
      db.close();
    }
  }
}

module.exports = { run };
