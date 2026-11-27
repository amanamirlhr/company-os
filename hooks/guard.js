'use strict';
// Runs before every shell command while the company-os plugin is enabled.
//  - CEO commands: the human is asked to confirm; any subagent is refused.
//  - Company agents may not rewrite the knowledge base or open the database file.
// It reads the command text, so it stops the normal route, not a deliberately disguised command.
const CEO_COMMAND = /\bceo-[a-z]+\b/;

function judge(input) {
  const command = String(input?.tool_input?.command ?? '');
  const subagent = Boolean(input?.agent_id);
  const companyAgent = String(input?.agent_type ?? '').startsWith('company-os:');
  const usesTool = /cos(\.js)?\b/.test(command);

  if (usesTool && CEO_COMMAND.test(command)) {
    return subagent
      ? ['deny', 'Only the CEO can do this. Employees must report to the CEO or create an approval request instead.']
      : ['ask', `CEO action in your company: ${command.slice(command.search(CEO_COMMAND)).slice(0, 600)}\nAllow only if you asked for exactly this.`];
  }
  if (companyAgent && usesTool && /\bknowledge-set\b/.test(command))
    return ['deny', 'Only the CEO updates the knowledge base from a chat. Put what you learned in your report.'];
  if (companyAgent && /\.companyos\b|company\.db\b/.test(command))
    return ['deny', 'Do not open the company database directly. Use the company tool.'];
  return null;
}

if (require.main === module) {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => { raw += chunk; });
  process.stdin.on('end', () => {
    try {
      const verdict = judge(JSON.parse(raw));
      if (verdict) {
        process.stdout.write(JSON.stringify({ hookSpecificOutput: {
          hookEventName: 'PreToolUse', permissionDecision: verdict[0], permissionDecisionReason: verdict[1],
        } }));
      }
    } catch (error) {
      // If the check itself fails, a CEO command is blocked and everything else carries on.
      if (CEO_COMMAND.test(raw)) {
        process.stderr.write(`CompanyOS guard failed, so the CEO command was blocked: ${error.message}`);
        process.exitCode = 2;
      }
    }
  });
}

module.exports = { judge };
