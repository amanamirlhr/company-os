'use strict';
// Runs Claude Code in the background for the dashboard, using the login already on this computer.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { InputError } = require('./store');

const TIMEOUT_MS = 8 * 60_000;

function findClaude() {
  if (process.env.CLAUDE_PATH) return process.env.CLAUDE_PATH;
  const exe = process.platform === 'win32' ? 'claude.exe' : 'claude';
  const extensions = path.join(os.homedir(), '.vscode', 'extensions');
  let bundled = [];
  try {
    bundled = fs.readdirSync(extensions)
      .filter((n) => n.startsWith('anthropic.claude-code-'))
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
      .map((n) => path.join(extensions, n, 'resources', 'native-binary', exe));
  } catch { /* VS Code is not installed */ }
  return [path.join(os.homedir(), '.local', 'bin', exe), ...bundled].find((p) => fs.existsSync(p)) ?? exe;
}

// `web: true` gives the model one tool, WebFetch. Otherwise it has no tools at all.
// It never gets a shell, files, connectors or the user's plugins: web pages are untrusted text.
function askClaude({ system, prompt, schema, web, model, budget, onMeta }) {
  const args = ['-p', '--restricted', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence',
    '--permission-prompts', 'none', '--output-format', 'json', '--json-schema', JSON.stringify(schema),
    '--system-prompt', system, '--tools', web ? 'WebFetch' : ''];
  if (web) args.push('--allowedTools', 'WebFetch');
  if (model && model !== 'default') args.push('--model', model);
  if (budget > 0) args.push('--max-budget-usd', String(budget));
  const env = { ...process.env };
  delete env.CLAUDECODE;
  delete env.CLAUDE_CODE_ENTRYPOINT;
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'cos-claude-'));

  return new Promise((resolve, reject) => {
    const child = spawn(findClaude(), args, { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => child.kill(), TIMEOUT_MS);
    const finish = (fn, value) => {
      clearTimeout(timer);
      fs.rm(cwd, { recursive: true, force: true }, () => {});
      fn(value);
    };
    child.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
    child.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
    child.on('error', (e) => finish(reject, new InputError(e.code === 'ENOENT'
      ? 'Claude Code was not found. Install it, or set CLAUDE_PATH to the claude program' : `Could not start Claude: ${e.message}`, 502)));
    child.on('close', (code, signal) => {
      let reply = null;
      try { reply = JSON.parse(out); } catch { /* handled below */ }
      const usage = reply?.usage ?? {};
      onMeta?.({ cost: reply?.total_cost_usd ?? 0, input: (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0), output: usage.output_tokens ?? 0 });
      if (reply && !reply.is_error && reply.structured_output) return finish(resolve, reply.structured_output);
      const why = signal ? 'it took too long and was stopped' : String(reply?.result || err || `exit code ${code}`).slice(0, 500);
      return finish(reject, new InputError(`Claude could not finish: ${why}`, 502));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
  });
}

module.exports = { askClaude, findClaude };
