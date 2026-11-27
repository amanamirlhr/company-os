---
name: status
description: Quick CompanyOS status for the CEO - open, blocked and finished engineering work and pending approvals. Use when the user asks how the company's work is going.
---

# Company status

Run `node "${CLAUDE_PLUGIN_ROOT}/cos.js" brief` and, for finished or blocked tasks you mention, `task --task <id>`. Do not start any agents and do not change anything.

Answer in the user's language, briefly: blocked work and why, work in progress and who has it, what is waiting for review or QA, and approvals waiting for the CEO. Use only what the records show.
