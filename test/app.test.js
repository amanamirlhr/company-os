'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createApp } = require('../server');

test('setup, login, hierarchy and safety rules', async (t) => {
  const server = createApp(':memory:');
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const call = async (method, url, body, headers = {}) => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie, ...headers }, body: body && JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, body: await res.json(), set };
  };
  const state = async () => (await call('GET', '/api/state')).body;

  assert.equal((await call('GET', '/api/state')).status, 401);
  const ceo = { name: 'Boss', email: 'boss@example.com', password: 'secret-pass-1', company: 'Test Co' };
  assert.equal((await call('POST', '/api/setup', { ...ceo, password: 'short' })).status, 400);
  const setup = await call('POST', '/api/setup', ceo);
  assert.equal(setup.status, 201);
  assert.match(setup.set, /HttpOnly; SameSite=Strict/);
  assert.equal((await call('POST', '/api/setup', ceo)).status, 409);

  let s = await state();
  assert.ok(s.departments.some((d) => d.name === 'Video Editing'));
  const dev = s.departments.find((d) => d.name === 'Development').id;

  // Team hired before the CTO exists must still join the chain once the CTO is added.
  assert.equal((await call('POST', `/api/departments/${dev}/hire`, { hod: 1, lead: 2, mid: 4 })).body.added, 7);
  const cto = (await call('POST', '/api/records/employees', { name: 'Tech Chief', level: 'cto' })).body;
  s = await state();
  const hod = s.employees.find((e) => e.level === 'hod');
  const leads = s.employees.filter((e) => e.level === 'lead');
  assert.equal(hod.manager_id, cto.id);
  assert.ok(leads.every((l) => l.manager_id === hod.id));
  assert.deepEqual(leads.map((l) => s.employees.filter((e) => e.manager_id === l.id).length), [2, 2]);
  assert.equal(new Set(s.employees.map((e) => e.name)).size, s.employees.length);

  assert.equal((await call('POST', `/api/departments/${dev}/hire`, { hod: 1 })).status, 400);
  assert.equal((await state()).employees.length, 8, 'failed hire changes nothing');
  assert.equal((await call('POST', '/api/records/employees', { name: 'X', level: 'cto' })).status, 400);
  assert.equal((await call('PUT', `/api/records/employees/${cto.id}`, { manager_id: leads[0].id, level: 'cto' })).status, 200);
  assert.equal((await state()).employees.find((e) => e.id === hod.id).manager_id, cto.id);
  assert.equal((await call('PUT', `/api/records/employees/${hod.id}`, { manager_id: leads[0].id })).status, 400, 'no reporting loop');
  assert.equal((await call('DELETE', `/api/records/employees/${hod.id}`, {})).status, 409);
  assert.equal((await call('DELETE', `/api/records/departments/${dev}`, {})).status, 409);

  const member = (await state()).employees.find((e) => e.level === 'mid');
  assert.equal((await call('POST', '/api/records/tasks', { title: 'A', assignee_id: member.id, status: 'blocked' })).status, 400);
  const task = (await call('POST', '/api/records/tasks', { title: 'A', assignee_id: member.id })).body;
  assert.equal(task.department_id, dev);
  const done = (await call('PUT', `/api/records/tasks/${task.id}`, { status: 'done' })).body;
  assert.ok(done.completed_at);
  assert.equal(done.title, 'A', 'partial update keeps other fields');
  const report = (await call('POST', '/api/records/reports', { from_id: member.id, body: 'ok' })).body;
  assert.equal(report.to_id, member.manager_id);

  assert.equal((await call('POST', '/api/records/users', { name: 'x' })).status, 404);
  assert.equal((await call('POST', '/api/records/projects', { name: 'x', status: 'nope' })).status, 400);
  assert.equal((await call('POST', '/api/records/projects', { name: 'x' }, { Origin: 'http://evil.example' })).status, 403);
  const foreignHost = await new Promise((resolve) => http.get({ port: server.address().port, host: '127.0.0.1', path: '/', headers: { Host: 'evil.example' } }, (r) => { r.resume(); resolve(r.statusCode); }));
  assert.equal(foreignHost, 403);

  await call('POST', '/api/logout', {});
  assert.equal((await call('GET', '/api/state')).status, 401);
  assert.equal((await call('POST', '/api/login', { email: ceo.email, password: 'wrong-pass' })).status, 401);
  assert.equal((await call('POST', '/api/login', ceo)).status, 200);
  for (const file of ['/', '/app.js', '/charts.js', '/styles.css']) assert.equal((await fetch(base + file)).status, 200);
  assert.equal((await fetch(`${base}/../server.js`)).status, 404);
});
