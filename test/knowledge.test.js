'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../server');
const { parseLinks } = require('../knowledge');

test('links are cleaned', () => {
  assert.deepEqual(parseLinks('Website: example.com\nhttps://a.example.org/x, javascript:alert(1) file:///etc ftp://x.com https://user:pw@evil.com hello'),
    ['https://example.com/', 'https://a.example.org/x']);
});

test('analysis, daily update, CEO rules and restore', async (t) => {
  const calls = [];
  let reply;
  const server = createApp(':memory:', { ask: async (request) => { calls.push(request); return reply; } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
    if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    return { status: res.status, body: await res.json() };
  };
  const job = async (url, body) => {
    const started = await call('POST', url, body);
    assert.equal(started.status, 202, started.body.error);
    for (;;) {
      const { body: state } = await call('GET', `/api/jobs/${started.body.job}`);
      if (state.status !== 'running') return state;
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  const company = async () => (await call('GET', '/api/state')).body.company;

  // Before an account exists the CEO can analyse links, with web access only.
  assert.equal((await call('POST', '/api/analyze', { links: 'nothing here' })).status, 400);
  reply = { about: 'A', knowledge: 'Built from site', pages_read: ['https://example.com/'], could_not_read: [], questions_for_ceo: [] };
  assert.equal((await job('/api/analyze', { name: 'Co', links: 'example.com' })).result.knowledge, 'Built from site');
  assert.equal(calls.at(-1).web, true);
  reply = { ...reply, pages_read: [], could_not_read: ['blocked'] };
  assert.match((await job('/api/analyze', { links: 'example.com' })).error, /No page could be read/);

  const long = 'Company knowledge. '.repeat(20);
  await call('POST', '/api/setup', { name: 'B', email: 'b@example.com', password: 'password-123', company: 'Co', knowledge: long, rules: 'Never deploy on Friday', analyzed: true });
  const signedIn = cookie;
  cookie = '';
  assert.equal((await call('POST', '/api/analyze', { links: 'example.com' })).status, 401, 'sign-in is needed after setup');
  assert.equal((await call('POST', '/api/kb/update', {})).status, 401);
  cookie = signedIn;

  // Nothing happened yet, so Claude is not called.
  const before = calls.length;
  assert.equal((await job('/api/kb/update', {})).result.changed, false);
  assert.equal(calls.length, before);

  await new Promise((r) => setTimeout(r, 15));
  await call('POST', '/api/records/projects', { name: 'New product' });
  reply = { changed: true, knowledge: 'tiny', summary: 's', suggestions: [] };
  assert.match((await job('/api/kb/update', {})).error, /delete much/);
  assert.equal((await company()).knowledge, long.trim());

  reply = { changed: true, knowledge: `${long}New product started.`, summary: 'Added the product', suggestions: ['Write a test plan'] };
  assert.equal((await job('/api/kb/update', {})).result.changed, true);
  assert.equal(calls.at(-1).web, false, 'daily update has no tools');
  assert.match(calls.at(-1).prompt, /New product/);
  const after = await company();
  assert.match(after.knowledge, /New product started/);
  assert.equal(after.rules, 'Never deploy on Friday');
  assert.equal(after.kb_error, null);

  const versions = (await call('GET', '/api/state')).body.kb_versions;
  assert.deepEqual(versions.map((v) => v.source), ['daily', 'analysis']);
  await call('POST', '/api/kb/restore', { id: versions.at(-1).id });
  assert.equal((await company()).knowledge, long.trim());
  assert.equal(server.runDailyIfDue(), undefined);
});
