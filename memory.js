'use strict';
// Writes the company as plain Markdown files, so it can be read without the dashboard.
const fs = require('node:fs');
const path = require('node:path');
const { workspaceDir } = require('./dbpath');

const NOTE = '<!-- Written by CompanyOS. Edits here are overwritten: tell Claude what to change. -->';
const one = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

function exportMemory(db, dir = path.join(workspaceDir(), 'memory')) {
  const company = db.prepare('SELECT * FROM company WHERE id = 1').get();
  if (!company) return null;
  const all = (sql) => db.prepare(sql).all();
  const section = (title, lines, none) => `## ${title}\n\n${lines.length ? lines.join('\n') : none}\n`;
  const files = {
    'company.md': [`# ${company.name}`, company.about ?? '', section('Links', one(company.links) ? [company.links] : [], 'None.'),
      section('CEO rules', company.rules ? [company.rules] : [], 'None yet.'), section('Knowledge base', company.knowledge ? [company.knowledge] : [], 'Empty.')],
    'team.md': ['# Team', ...all('SELECT id, name FROM departments ORDER BY id').map((d) => {
      const people = db.prepare(`SELECT e.name, e.level, m.name AS boss FROM employees e LEFT JOIN employees m ON m.id = e.manager_id
        WHERE e.department_id = ? AND e.status = 'active' ORDER BY e.id`).all(d.id);
      return people.length ? section(d.name, people.map((p) => `- ${p.name} (${p.level}), reports to ${p.boss ?? 'CEO'}`), '') : '';
    }).filter(Boolean),
    section('Leadership', all("SELECT name FROM employees WHERE level = 'cto' AND status = 'active'").map((p) => `- ${p.name} (CTO), reports to CEO`), 'No CTO yet.')],
    'work.md': ['# Work',
      section('Projects', all('SELECT name, status, repo FROM projects ORDER BY id').map((p) => `- ${p.name} [${p.status}]${p.repo ? ` code: ${p.repo}` : ''}`), 'No projects yet.'),
      section('Tasks', all(`SELECT t.id, t.title, t.status, t.blocker, a.name AS who FROM tasks t LEFT JOIN employees a ON a.id = t.assignee_id ORDER BY t.id DESC LIMIT 300`)
        .map((t) => `- #${t.id} [${t.status}] ${one(t.title)}: ${t.who ?? 'unassigned'}${t.blocker ? ` (blocked: ${one(t.blocker)})` : ''}`), 'No tasks yet.')],
    'approvals.md': ['# Approvals', section('Requests', all('SELECT id, title, detail, status FROM approvals ORDER BY id DESC LIMIT 100')
      .map((a) => `- #${a.id} [${a.status}] ${one(a.title)}: ${one(a.detail)}`), 'None.')],
    'reports.md': ['# Latest reports', ...all(`SELECT r.kind, r.body, r.created_at, e.name AS who FROM reports r LEFT JOIN employees e ON e.id = r.from_id ORDER BY r.id DESC LIMIT 30`)
      .map((r) => `## ${r.created_at.slice(0, 10)} ${r.who ?? ''} (${r.kind})\n\n${r.body}\n`)],
    'meetings.md': ['# Meetings', ...all('SELECT title, day, participants, notes, actions FROM meetings ORDER BY id DESC LIMIT 30')
      .map((m) => `## ${m.day} ${m.title}\n\n${m.participants ?? ''}\n\n${m.notes ?? ''}\n\n**Actions:** ${m.actions ?? 'none'}\n`)],
  };
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, parts] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), `${NOTE}\n\n${parts.join('\n\n')}\n`);
  return dir;
}

module.exports = { exportMemory };
