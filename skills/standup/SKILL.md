---
name: standup
description: Company standup. Department heads report to the CTO, the meeting is recorded, and the CTO reports to the CEO.
disable-model-invocation: true
---

# Company standup

Company tool: `node "${CLAUDE_PLUGIN_ROOT}/cos.js"`.

1. Run `check` and `overview`. If there is no CTO, tell the CEO and stop.
2. Only departments with open, blocked or newly finished work since the last meeting need to report. This saves usage. For each, if it has a HOD, run Agent `company-os:department-head` with the HOD's id, name and department. Without a HOD, the CTO reads that department's records.
3. Run Agent `company-os:cto` with the CTO's id and the heads' reports. Ask it to compare them with the records, list problems between departments and improvements, record the discussion with `meeting-add` (participants are only those who actually took part, with action items and owners), and report to the CEO.
4. Give the CEO a short summary in their language: progress, blocked work and why, decisions needed, pending approvals.

A standup only reports. Do not start, change or finish tasks. If nothing happened, say exactly that and run no agents.
