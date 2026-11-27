'use strict';
// Lets the CEO open or close the dashboard from chat. The company works without it.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { dbPath } = require('./dbpath');
const { version: VERSION } = require('./package.json');

const stateFile = () => path.join(path.dirname(dbPath()), 'dashboard.json');
const saved = () => { try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch { return null; } };

async function isOurs(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/session`, { signal: AbortSignal.timeout(1500) });
    const session = await res.json();
    return session.app === 'company-os' ? { version: session.version ?? 'older' } : false;
  } catch { return false; }
}

async function dashboard(action = 'start', port = Number(process.env.PORT) || 4400) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid port');
  const url = `http://localhost:${port}`;
  if (action === 'status') return { running: Boolean(await isOurs(port)), url };
  if (action === 'stop') {
    const state = saved();
    // Only stop a process this tool started, and only while it still answers as the dashboard.
    if (!state || !(await isOurs(state.port))) return { stopped: false, note: 'No dashboard started from chat is running' };
    process.kill(state.pid);
    fs.rmSync(stateFile(), { force: true });
    return { stopped: true };
  }
  if (action !== 'start') throw new Error('Action must be start, stop or status');
  const found = await isOurs(port);
  if (found && found.version !== VERSION)
    return { running: true, outdated: true, url, note: `An older CompanyOS dashboard (${found.version}) is running on this port. Close it (dashboard --action stop, or end its terminal), then start again` };
  if (found) return { running: true, url, note: 'It was already running' };
  const child = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
    detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, PORT: String(port) },
  });
  child.unref();
  for (let i = 0; i < 30; i++) {
    await new Promise((resolve) => { setTimeout(resolve, 300); });
    if (child.exitCode !== null) break;
    if (await isOurs(port)) {
      fs.writeFileSync(stateFile(), JSON.stringify({ pid: child.pid, port }));
      return { running: true, url, note: 'The first visit asks the CEO to create a dashboard login' };
    }
  }
  throw new Error(`The dashboard did not start. Port ${port} may be in use by another program`);
}

module.exports = { dashboard };
