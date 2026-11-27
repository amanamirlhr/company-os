# Testing report (version 1.1.0, 28 November 2026)

Two kinds of tests: automated tests that need no AI and can be run by anyone, and live tests with real
Claude agents on a separate test company.

## Automated: 28 of 28 pass

    npm test

| Area | What is checked |
|---|---|
| Login and safety | first-run setup, wrong password, sign-in required, cross-site and foreign-host requests blocked |
| Hierarchy | automatic reporting lines, one CTO, one HOD per department, no reporting loops, safe deletes |
| Code workflow | real git commit required, lead review, QA only, nobody approves own work, three failures block |
| Other departments | non-empty file inside the task folder, path escape refused, manager review finishes the task |
| One-prompt company | one plan creates everything, a bad plan creates nothing |
| Working hours | days, edges, overnight shifts, 24 hours, off |
| Settings | invalid times, days, models, limits and parallel counts refused; model precedence |
| Scheduler | delegate → work → review without a person; off and out-of-hours do nothing |
| Spending | daily money, daily runs and department limits stop new runs |
| Failure handling | no-progress loop stopped after two tries, half-finished and crashed runs, usage-limit pause, recovery after interruption |
| Parallel work | the same employee or code folder is never used twice at once |
| Unattended code | nothing runs until the CEO allows it |
| Teamwork | requests between departments, waiting and resuming, request limits and chains, questions along the reporting line |
| Routines and orders | no duplicates, CTO planning, a question to the CEO is not repeated |
| Meetings | two rounds, participants see each other, chosen models, budget respected |
| Agent isolation | scheduled agents cannot run CEO commands or act as another employee; per-role tool lists |
| Guard hook | CEO commands ask the person and are refused to subagents |
| Knowledge base | link cleaning, analysis, daily update, version restore, CEO rules untouched |
| Dashboard | opens and closes from the command line, login for a company made in chat |

GitHub Actions runs them on Windows, macOS and Linux.

## Live: real Claude agents

Run on 28 November 2026 on Windows 11, on a test company ("QA Lab") that is separate from any real one.
Claude Code reported **$0.92 for 25 agent runs** (an estimate on a subscription). Tasks were tiny.

| # | Test | Result |
|---|---|---|
| 1 | A lead delegates, a specialist writes SEO meta tags, the lead reviews | Pass |
| 2 | Social Media asks Design for a banner, waits, resumes when it arrives | Pass. The CTO first **failed** the post for an unsupported claim; it was fixed and passed |
| 3 | Code: lead → developer → lead review → QA | Pass. Checked separately: tests pass, work is on its own branch, not merged, no remote |
| 4 | A question from the CTO is answered | Pass |
| 5 | A daily routine creates its task and it is completed | Pass |
| 6 | A queued CEO order is planned by the CTO and completed | Pass |
| 7 | Meeting: two employees discuss in two rounds, the CTO records decisions and disagreements | Pass |
| 8 | Background scheduler: start, 24-hour mode, two agents in parallel, idle, stop | Pass |
| 9 | A different model per department (Haiku for Social Media, Sonnet elsewhere) | Pass |
| 10 | Commands outside a role's tool list are refused | Pass. Agents used allowed tools instead |
| 11 | In an interactive session, a subagent that tries a CEO command | Blocked by the hook |
| 12 | The `ceo` skill loads and reports status in an interactive session | Pass |

Earlier live tests: one-sentence company plan for a non-technical bakery owner, its social content with a
CTO review, website analysis of a public site, and a daily knowledge update that ignored an instruction
planted in meeting notes (one trial, not a guarantee).

![QA Lab task board](docs/screenshots/test-lab-board.png)
![A real code task: developer, lead review and QA notes](docs/screenshots/test-lab-task-code.png)
![A request between departments](docs/screenshots/test-lab-department-request.png)
![A real meeting](docs/screenshots/test-lab-meeting.png)
![Real scheduled runs with model and cost](docs/screenshots/test-lab-runs.png)

## Problems found by testing, and fixed

- A command-line crash after any change that the first tests did not cover.
- The first-run skill assumed every company builds software.
- A lead had to guess the delegate command.
- A department could not read files another department delivered to it.
- After an update, an old dashboard still running served a broken page; it is now reported as outdated.

## Known limits

- In unattended mode, agents may only run allow-listed commands. In the code test, QA could not run its
  own extra probe script, so that edge testing **did not happen**; QA said so in its note.
- Agents often try a combined shell command first and are refused. The prompt now discourages it.
- A passing review is not proof of correct work. Check anything important.
- Not tested: video editing, `bypass permissions` mode, long (multi-day) 24-hour operation, macOS and
  Linux with real agents, and the interactive `start`, `order`, `standup` and `autopilot` skills from
  beginning to end. Whether VS Code showed the permission popup for a CEO command could not be observed
  by the tester.
