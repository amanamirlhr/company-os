'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { openDb, DEFAULT_DEPARTMENTS } = require('./db');
const { createStore, InputError } = require('./store');
const { ENTITIES } = require('./schema');
const { dbPath, workspaceDir } = require('./dbpath');
const { askClaude } = require('./claude');
const { createKnowledge, parseLinks } = require('./knowledge');
const { exportMemory } = require('./memory');
const { createAutomation } = require('./automation');
const runner = require('./runner');

const SESSION_DAYS = 7;
const { version: VERSION } = require('./package.json');
const PUBLIC = path.join(__dirname, 'public');
const FILES = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/charts.js': ['charts.js', 'text/javascript'],
  '/automation.js': ['automation.js', 'text/javascript'],
  '/styles.css': ['styles.css', 'text/css'],
};
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');
const hashPassword = (password, salt) => crypto.scryptSync(password, salt, 64).toString('hex');

function createApp(dbFile, { ask = askClaude, memoryDir = null } = {}) {
  const db = openDb(dbFile);
  const store = createStore(db);
  const knowledge = createKnowledge(db, store, ask);
  const automation = createAutomation(db, store);
  // The scheduler works on the company file named by the environment. A dashboard showing any
  // other file (the demo, a test) must not be able to start it.
  const ownsScheduler = path.resolve(dbFile) === path.resolve(dbPath());

  // Claude work takes minutes, so it runs as a job the browser can check on. One at a time.
  const jobs = new Map();
  let running = null;
  const startJob = (work) => {
    if (running) throw new InputError('Claude is already working on the knowledge base. Wait for it to finish', 409);
    const id = crypto.randomBytes(12).toString('hex');
    const job = { status: 'running' };
    jobs.set(id, job);
    running = id;
    Promise.resolve().then(work)
      .then((result) => Object.assign(job, { status: 'done', result }))
      .catch((error) => {
        if (!(error instanceof InputError)) console.error(error);
        Object.assign(job, { status: 'error', error: error instanceof InputError ? error.message : 'Something went wrong' });
      })
      .finally(() => { running = null; });
    return id;
  };
  const runDailyIfDue = () => {
    if (!running && knowledge.dailyDue()) startJob(() => knowledge.update());
  };
  const failures = { count: 0, until: 0 };

  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', ...headers });
    res.end(JSON.stringify(body));
  };

  const readBody = (req) => new Promise((resolve, reject) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 200_000) { reject(new InputError('Request too large', 413)); req.destroy(); }
    });
    req.on('end', () => {
      try {
        const body = raw ? JSON.parse(raw) : {};
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
        resolve(body);
      } catch { reject(new InputError('Invalid request')); }
    });
    req.on('error', reject);
  });

  // Browsers share cookies between ports on localhost, so each server gets its own cookie name.
  const cookieName = (req) => `cos_session_${req.socket.localPort}`;
  const tokenOf = (req) => new RegExp(`(?:^|;\\s*)${cookieName(req)}=([a-f0-9]{64})`).exec(req.headers.cookie ?? '')?.[1];

  const userOf = (req) => {
    const token = tokenOf(req);
    if (!token) return null;
    return db.prepare('SELECT u.id, u.name, u.email FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires > ?')
      .get(sha256(token), Date.now()) ?? null;
  };

  const startSession = (req, userId) => {
    const token = crypto.randomBytes(32).toString('hex');
    db.prepare('DELETE FROM sessions WHERE expires <= ?').run(Date.now());
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(sha256(token), userId, Date.now() + SESSION_DAYS * 864e5);
    return { 'Set-Cookie': `${cookieName(req)}=${token};HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_DAYS * 86400}` };
  };

  const isSetUp = () => Boolean(db.prepare('SELECT 1 FROM users LIMIT 1').get());
  const str = (v, max = 20000) => String(v ?? '').trim().slice(0, max);

  async function api(req, res, url) {
    const route = `${req.method} ${url.pathname}`;
    let body = {};
    if (req.method !== 'GET') {
      // Block cross-site requests: same origin only, JSON only.
      const origin = req.headers.origin;
      if (origin && origin !== `http://${req.headers.host}`) throw new InputError('Blocked: different origin', 403);
      if (!String(req.headers['content-type']).startsWith('application/json')) throw new InputError('JSON required', 415);
      body = await readBody(req);
    }

    if (route === 'GET /api/session') {
      const existing = isSetUp() ? null : db.prepare('SELECT name FROM company').get()?.name;
      return send(res, 200, { app: 'company-os', version: VERSION, setUp: isSetUp(), user: userOf(req), company: existing ?? null });
    }

    if (route === 'POST /api/setup') {
      if (isSetUp()) throw new InputError('Setup is already complete', 409);
      const name = str(body.name, 100);
      const email = str(body.email, 200).toLowerCase();
      const password = String(body.password ?? '');
      // A company made from chat only needs a dashboard login.
      const existing = db.prepare('SELECT name FROM company').get();
      const company = existing?.name ?? str(body.company, 150);
      if (!name || !company) throw new InputError('Your name and company name are required');
      if (!/^\S+@\S+\.\S+$/.test(email)) throw new InputError('Enter a valid email');
      if (password.length < 8 || password.length > 200) throw new InputError('Password must be 8 to 200 characters');
      const salt = crypto.randomBytes(16).toString('hex');
      db.exec('BEGIN');
      let userId;
      try {
        userId = Number(db.prepare('INSERT INTO users (name, email, salt, hash) VALUES (?, ?, ?, ?)')
          .run(name, email, salt, hashPassword(password, salt)).lastInsertRowid);
        if (!existing) {
        db.prepare('INSERT INTO company (id, name, about, links, knowledge, rules) VALUES (1, ?, ?, ?, ?, ?)')
          .run(company, str(body.about), str(body.links), str(body.knowledge), str(body.rules));
        if (str(body.knowledge)) knowledge.addVersion(body.analyzed ? 'analysis' : 'ceo', 'Knowledge base at company setup');
        const stamp = new Date().toISOString();
        for (const [dept, description] of DEFAULT_DEPARTMENTS) {
          db.prepare('INSERT INTO departments (name, description, created_at, updated_at) VALUES (?, ?, ?, ?)').run(dept, description, stamp, stamp);
        }
        store.log(name, `Company created: ${company}`);
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      if (!existing && str(body.cto, 100)) store.save('employees', { name: str(body.cto, 100), level: 'cto', title: 'Chief Technology Officer' }, name);
      return send(res, 201, { ok: true }, startSession(req, userId));
    }

    if (route === 'POST /api/login') {
      if (failures.until > Date.now()) throw new InputError('Too many attempts. Wait one minute', 429);
      const user = db.prepare('SELECT * FROM users WHERE email = ?').get(str(body.email, 200).toLowerCase());
      // Hash even for unknown emails so response time does not reveal which emails exist.
      const given = Buffer.from(hashPassword(String(body.password ?? '').slice(0, 200), user?.salt ?? 'none'), 'hex');
      if (!user || !crypto.timingSafeEqual(given, Buffer.from(user.hash, 'hex'))) {
        if (++failures.count >= 5) { failures.until = Date.now() + 60_000; failures.count = 0; }
        throw new InputError('Wrong email or password', 401);
      }
      failures.count = 0;
      return send(res, 200, { ok: true }, startSession(req, user.id));
    }

    const user = userOf(req);

    // Analysing links is also needed on the first-run screen, before an account exists.
    const jobRoute = /^\/api\/jobs\/([a-f0-9]{24})$/.exec(url.pathname);
    if (route === 'POST /api/analyze' || (jobRoute && req.method === 'GET')) {
      if (!user && isSetUp()) throw new InputError('Please sign in', 401);
      if (jobRoute) {
        const job = jobs.get(jobRoute[1]);
        if (!job) throw new InputError('This job no longer exists. Start again', 404);
        return send(res, 200, job);
      }
      if (!parseLinks(body.links).length) throw new InputError('Add at least one website link first');
      return send(res, 202, { job: startJob(() => knowledge.analyze(body)) });
    }
    if (!user) throw new InputError('Please sign in', 401);

    if (route === 'POST /api/kb/update') return send(res, 202, { job: startJob(() => knowledge.update()) });
    if (route === 'POST /api/kb/restore') { knowledge.restore(body.id, user.name); return send(res, 200, { ok: true }); }
    const version = /^\/api\/kb\/(\d+)$/.exec(url.pathname);
    if (version && req.method === 'GET') {
      const row = db.prepare('SELECT * FROM kb_versions WHERE id = ?').get(Number(version[1]));
      if (!row) throw new InputError('Version not found', 404);
      return send(res, 200, row);
    }

    if (route === 'POST /api/logout') {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(tokenOf(req)));
      return send(res, 200, { ok: true }, { 'Set-Cookie': `${cookieName(req)}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` });
    }
    if (route === 'GET /api/state') {
      const state = ownsScheduler ? await runner.control('status') : { running: false, status: 'not available here' };
      return send(res, 200, { schema: ENTITIES, ...store.snapshot(), automation: { ...automation.view(), runner: state } });
    }
    if (route === 'POST /api/automation') {
      const setters = { schedule: automation.setSchedule, budget: automation.setBudget, model: automation.setModel, options: automation.setOption };
      if (!Object.hasOwn(setters, body.kind)) throw new InputError('Unknown setting');
      setters[body.kind](body, user.name);
      return send(res, 200, { ok: true });
    }
    if (route === 'POST /api/runner') {
      if (!ownsScheduler) throw new InputError('The scheduler cannot be started from the demo or a test copy', 403);
      if (!['start', 'once', 'stop'].includes(body.action)) throw new InputError('Unknown action');
      const result = await runner.control(body.action);
      store.log(user.name, `Scheduler: ${body.action}`);
      return send(res, 200, result);
    }
    if (route === 'PUT /api/company') {
      const name = str(body.name, 150);
      if (!name) throw new InputError('Company name is required');
      const old = db.prepare('SELECT about, knowledge FROM company WHERE id = 1').get();
      if (!db.prepare('SELECT 1 FROM kb_versions LIMIT 1').get() && old.knowledge) knowledge.addVersion('start', 'Before this change');
      db.prepare('UPDATE company SET name = ?, about = ?, links = ?, knowledge = ?, rules = ?, auto_daily = ? WHERE id = 1')
        .run(name, str(body.about), str(body.links), str(body.knowledge), str(body.rules), body.auto_daily ? 1 : 0);
      if (str(body.knowledge) !== (old.knowledge ?? '') || str(body.about) !== (old.about ?? '')) {
        knowledge.addVersion(body.analyzed ? 'analysis' : 'ceo', body.analyzed ? 'Saved the analysis of the company links' : 'Edited by the CEO');
      }
      store.log(user.name, 'Updated company profile');
      return send(res, 200, { ok: true });
    }

    const hire = /^\/api\/departments\/(\d+)\/hire$/.exec(url.pathname);
    if (hire && req.method === 'POST') return send(res, 201, { added: store.hireTeam(Number(hire[1]), body, user.name) });

    const match = /^\/api\/records\/([a-z]+)(?:\/(\d+))?$/.exec(url.pathname);
    if (match) {
      const [, table, id] = match;
      if (req.method === 'POST' && !id) return send(res, 201, store.save(table, body, user.name));
      if (req.method === 'PUT' && id) return send(res, 200, store.save(table, body, user.name, Number(id)));
      if (req.method === 'DELETE' && id) { store.remove(table, Number(id), user.name); return send(res, 200, { ok: true }); }
    }
    throw new InputError('Not found', 404);
  }

  const server = http.createServer(async (req, res) => {
    try {
      // Only answer to local host names (stops DNS rebinding attacks).
      if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '')) return send(res, 403, { error: 'Forbidden host' });
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) {
        // Changes made in the dashboard also reach the Markdown memory files.
        if (memoryDir && req.method !== 'GET') res.on('finish', () => { if (res.statusCode < 300) try { exportMemory(db, memoryDir); } catch (e) { console.error(e.message); } });
        return await api(req, res, url);
      }
      if (url.pathname === '/favicon.ico') { res.writeHead(204, SECURITY_HEADERS); return res.end(); }
      const file = Object.hasOwn(FILES, url.pathname) ? FILES[url.pathname] : null;
      if (req.method !== 'GET' || !file) return send(res, 404, { error: 'Not found' });
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': `${file[1]}; charset=utf-8` });
      res.end(fs.readFileSync(path.join(PUBLIC, file[0])));
    } catch (error) {
      if (!(error instanceof InputError)) console.error(error);
      if (!res.headersSent) send(res, error.status ?? 500, { error: error instanceof InputError ? error.message : 'Something went wrong' });
    }
  });
  server.on('close', () => db.close());
  server.runDailyIfDue = runDailyIfDue;
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 4400;
  const dbFile = dbPath();
  const server = createApp(dbFile, { memoryDir: path.join(workspaceDir(), 'memory') });
  server.listen(port, '127.0.0.1', () => {
    console.log(`CompanyOS is running: http://localhost:${port}\nCompany data: ${dbFile}`);
    // The daily knowledge update runs once a day while the dashboard is running.
    const check = () => { try { server.runDailyIfDue(); } catch (error) { console.error(error.message); } };
    setTimeout(check, 60_000);
    setInterval(check, 30 * 60_000);
  });
}

module.exports = { createApp };
