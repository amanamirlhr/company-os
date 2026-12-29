---
name: work
description: The SoloCEO company does an order - the CTO plans it, departments deliver real work, managers review it and QA tests code.
argument-hint: what you want done
disable-model-invocation: true
---

# Do the work

The CEO's order comes with this skill. If there is none, ask what they want done.

You coordinate. You do not plan, do, review or test the work yourself. Read `memory.md` in the plugin's `start` skill folder (next to this skill's own folder) and the `SoloCEO/` files. If the order is unclear, ask.

## Employees
Use the Agent tool with `subagent_type` `solo-ceo:<role>`: `cto`, `department-head`, `team-lead`, `developer`, `qa-engineer`, `specialist`, `reviewer`. Give each: its employee ID, name, level and department, the job, the task ID, the full path of the `SoloCEO/` folder, the full path of that `memory.md` and, for specialists and reviewers, of `departments.md` in this skill's own folder. Also give today's date. If the reviewer is the CTO, run `solo-ceo:reviewer` with the CTO's identity. Run one at a time. If an agent cannot be started, say so and stop; do not do its job.

## Before software work
Development needs an employee and QA a tester. The code folder must be a git repository with a commit and no uncommitted changes. If not, tell the CEO and ask.

## Steps
1. `cto` plans and creates task files. If it has questions, ask the CEO.
2. Show the plan and roughly how many agents will run. More than three tasks: wait for a yes.
3. Per task, in order: a lead with a team delegates first. Code: `developer` → `team-lead` review → `qa-engineer`. Other work: `specialist` → `reviewer` (the author's manager).
4. After each step, read the task file and follow its recorded status, not the agent's summary. `blocked`: stop dependent work and ask the CTO, then the CEO. If another department's work is needed, create that task first, and mark the waiting task `Waiting for: T-...`.
5. Check the evidence yourself: the delivered file exists, or the commit exists.
6. The `cto` reports. For anything to be merged, published or sent, add one pending approval naming exactly what. Do not merge, push, publish or send.

Finish with: done, not done, where the files are, review evidence, what needs the CEO. Then update the dashboard if one exists.
