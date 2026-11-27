'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { ENTITIES } = require('./schema');

const DEFAULT_DEPARTMENTS = [
  ['BD & Sales', 'Leads, qualification, proposals, pricing and contracts'],
  ['Business Analysis', 'Requirements and scope'],
  ['Project Management', 'Planning, sprints, deadlines and client updates'],
  ['Design', 'Wireframes, UI/UX and developer handoff'],
  ['Development', 'Architecture, coding and code review'],
  ['QA', 'Test plans, bugs, regression and UAT support'],
  ['DevOps', 'Deployment, servers, monitoring and backups'],
  ['Video Editing', 'Product, promo and social videos'],
  ['Marketing', 'Campaigns, brand and lead generation'],
  ['Social Media', 'Content calendar, posts and engagement'],
  ['SEO', 'Audits, keywords, content and rankings'],
  ['HR', 'Hiring, onboarding, workload and appraisals'],
  ['Accounts', 'Invoices, payments, expenses and project profit'],
  ['Client Support', 'Customer questions and replies, after-sale problems and maintenance'],
];

function sqlType(field) {
  if (field.type === 'int' || field.type === 'ref') return 'INTEGER';
  if (field.type === 'money') return 'REAL';
  return 'TEXT';
}

function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS company (id INTEGER PRIMARY KEY CHECK (id = 1), name TEXT NOT NULL, about TEXT, links TEXT, knowledge TEXT);
    CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor TEXT NOT NULL, text TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS runs (id INTEGER PRIMARY KEY AUTOINCREMENT, started_at TEXT NOT NULL, finished_at TEXT, employee_id INTEGER, task_id INTEGER, step TEXT NOT NULL, model TEXT, status TEXT NOT NULL, cost_usd REAL, input_tokens INTEGER, output_tokens INTEGER, summary TEXT);
    CREATE TABLE IF NOT EXISTS kb_versions (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, source TEXT NOT NULL, summary TEXT, suggestions TEXT, about TEXT, knowledge TEXT);
  `);
  const companyColumns = new Set(db.prepare('PRAGMA table_info(company)').all().map((c) => c.name));
  for (const [name, type] of [['rules', 'TEXT'], ['auto_daily', 'INTEGER NOT NULL DEFAULT 1'], ['kb_day', 'TEXT'], ['kb_at', 'TEXT'], ['kb_error', 'TEXT']]) {
    if (!companyColumns.has(name)) db.exec(`ALTER TABLE company ADD COLUMN ${name} ${type}`);
  }
  // Table order in ENTITIES matters: a table must come after the ones it references.
  for (const [table, entity] of Object.entries(ENTITIES)) {
    const columns = Object.entries(entity.fields).map(([name, f]) => {
      let column = `${name} ${sqlType(f)}`;
      if (f.type === 'ref') column += ` REFERENCES ${f.ref}(id) ON DELETE SET NULL`;
      return column;
    });
    db.exec(`CREATE TABLE IF NOT EXISTS ${table} (id INTEGER PRIMARY KEY AUTOINCREMENT, ${columns.join(', ')}, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
    // Databases made by an older version get the new columns.
    const existing = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
    Object.keys(entity.fields).forEach((name, i) => {
      if (!existing.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${columns[i]}`);
    });
  }
  return db;
}

module.exports = { openDb, DEFAULT_DEPARTMENTS };
