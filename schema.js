'use strict';
// One definition drives the database, the API validation and the forms in the browser.
const text = (label, extra) => ({ type: 'text', label, ...extra });
const long = (label, extra) => ({ type: 'long', label, ...extra });
const date = (label) => ({ type: 'date', label });
const ref = (label, table, extra) => ({ type: 'ref', ref: table, label, ...extra });
const pick = (label, options) => ({ type: 'enum', label, options, default: options[0] });

const LEVELS = ['cto', 'hod', 'lead', 'senior', 'mid', 'junior', 'intern'];

const ENTITIES = {
  departments: { one: 'Department', fields: {
    name: text('Name', { required: true }),
    description: long('What this department does'),
  } },
  employees: { one: 'Employee', fields: {
    name: text('Name', { required: true }),
    level: text('Level (or type a custom one)', { required: true, suggest: LEVELS }),
    title: text('Job title'),
    department_id: ref('Department', 'departments'),
    manager_id: ref('Reports to (empty = automatic)', 'employees'),
    responsibilities: long('Responsibilities and skills'),
    status: pick('Status', ['active', 'inactive']),
  } },
  projects: { one: 'Project', fields: {
    name: text('Name', { required: true }),
    client: text('Client'),
    status: pick('Status', ['planning', 'active', 'on_hold', 'delivered']),
    due: date('Due date'),
    description: long('Description'),
    repo: text('Code folder on this computer (full path)'),
  } },
  tasks: { one: 'Task', fields: {
    title: text('Title', { required: true }),
    description: long('Details'),
    project_id: ref('Project', 'projects'),
    department_id: ref('Department (empty = assignee\'s)', 'departments'),
    assignee_id: ref('Assigned to', 'employees'),
    assigned_by_id: ref('Assigned by (empty = CEO)', 'employees'),
    status: pick('Status', ['todo', 'in_progress', 'review', 'testing', 'blocked', 'done']),
    priority: pick('Priority', ['medium', 'low', 'high', 'urgent']),
    due: date('Due date'),
    blocker: long('Why is it blocked or slow?'),
    completed_at: { type: 'date', label: 'Completed on', auto: true },
    started_at: { type: 'text', label: 'Started at', auto: true },
    waiting_on: { type: 'int', label: 'Waiting for task', auto: true },
    requested_for: { type: 'int', label: 'Requested for task', auto: true },
    routine_id: { type: 'int', label: 'From routine', auto: true },
  } },
  messages: { one: 'Question', fields: {
    from_id: ref('From', 'employees', { required: true }),
    to_id: ref('To', 'employees', { required: true }),
    task_id: ref('About task', 'tasks'),
    body: long('Question', { required: true }),
    answer: long('Answer'),
  } },
  routines: { one: 'Routine', fields: {
    title: text('Title', { required: true }),
    details: long('What to do each time, with acceptance criteria', { required: true }),
    assignee_id: ref('Who does it', 'employees', { required: true }),
    every: pick('How often', ['daily', 'weekdays', 'weekly']),
    active: pick('Active', ['on', 'off']),
    last_day: { type: 'date', label: 'Last created', auto: true },
  } },
  orders: { one: 'Order', fields: {
    text: long('What should the company do?', { required: true }),
    status: pick('Status', ['queued', 'planned', 'needs_ceo', 'failed', 'closed']),
    result: long('CTO reply'),
  } },
  reviews: { one: 'Review', fields: {
    task_id: ref('Task', 'tasks', { required: true }),
    by_id: ref('By', 'employees', { required: true }),
    stage: pick('Stage', ['submitted', 'code_review', 'qa', 'review']),
    verdict: pick('Result', ['pass', 'fail']),
    note: long('Notes and evidence', { required: true }),
    commit_ref: text('Git commit or delivered file'),
  } },
  worklogs: { one: 'Work log', fields: {
    employee_id: ref('Employee', 'employees', { required: true }),
    task_id: ref('Task', 'tasks'),
    minutes: { type: 'int', label: 'Minutes of work', required: true },
    day: date('Date'),
    note: long('What was done'),
  } },
  reports: { one: 'Report', fields: {
    from_id: ref('From', 'employees', { required: true }),
    to_id: ref('To (empty = their manager, or CEO)', 'employees'),
    kind: pick('Type', ['daily', 'weekly', 'status', 'escalation']),
    body: long('Report', { required: true }),
  } },
  meetings: { one: 'Meeting', fields: {
    title: text('Title', { required: true }),
    day: date('Date'),
    participants: text('Participants'),
    notes: long('Discussion'),
    actions: long('Action items'),
  } },
  approvals: { one: 'Approval', fields: {
    title: text('What needs approval?', { required: true }),
    detail: long('Detail'),
    requested_by_id: ref('Requested by', 'employees'),
    status: pick('Status', ['pending', 'approved', 'rejected']),
  } },
  leads: { one: 'Lead', fields: {
    title: text('Opportunity', { required: true }),
    client: text('Client'),
    source: text('Source'),
    stage: pick('Stage', ['new', 'qualified', 'proposal', 'negotiation', 'won', 'lost']),
    value: { type: 'money', label: 'Estimated value' },
    owner_id: ref('Owner', 'employees'),
  } },
  invoices: { one: 'Invoice', fields: {
    client: text('Client', { required: true }),
    project_id: ref('Project', 'projects'),
    milestone: text('Milestone'),
    amount: { type: 'money', label: 'Amount', required: true },
    status: pick('Status', ['draft', 'sent', 'paid', 'overdue']),
    due: date('Due date'),
  } },
};

module.exports = { ENTITIES, LEVELS };
