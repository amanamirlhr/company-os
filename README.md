# CompanyOS

**Run an AI company from Claude Code. Describe your business in one sentence, in your own language.**

CompanyOS is a Claude Code plugin. You are the CEO. It gives you a CTO, departments with named AI
employees, managers who review their work, a QA step for code, approvals that only you decide, working
hours (up to 24 a day), a model and spending limit of your choice, and a company memory you can read as
plain files.

**Everything works from the chat. The web dashboard is optional**, for when you want to see it.

![CEO dashboard with sample data](docs/screenshots/overview.png)

[Screenshots](#screenshots) · [Testing report](TESTING.md)

[Roman Urdu mein shuru karne ka tareeqa neeche hai](#roman-urdu).

## Which edition should I install?

This repository has two plugins. **Install only one of them.** Both have skills such as `start` and
`ceo`, so with both installed, a plain-language request could pick the wrong one.

| | **CompanyOS** (this page) | **[SoloCEO](solo-ceo/)** |
|---|---|---|
| Choose it if you want | Scheduled work, spending limits and rules enforced by code | A lighter setup made only of skills and agents |
| Needs Node.js 24 or newer | Yes | No |
| Company is saved in | A local database, plus readable files | Markdown files |
| Dashboard (optional) | Web app on your computer | Claude artifact |
| Works on a schedule, up to 24 hours a day | Yes | No |
| Spending limits | Yes | No |
| Approval and workflow rules | Checked by code | Written instructions |
| Install | `company-os@company-os` | `solo-ceo@company-os` |

The rest of this page is about CompanyOS. For SoloCEO, see [its own page](solo-ceo/).

## Install

You need [Claude Code](https://claude.com/claude-code), [Node.js](https://nodejs.org) 24 or newer (the
"LTS" download), and [git](https://git-scm.com) if you want it to build software. No other packages.

In Claude Code:

    /plugin marketplace add amanamirlhr/company-os
    /plugin install company-os@company-os

Then open a **new chat**.

## Create your company

    /company-os:start I run a small web agency. Our website is https://example.com

It reads your website, writes the company knowledge base, suggests a CTO, a team and safety rules, and
creates the company after you say yes. Claude Code asks your permission before anything is created.

## Run it

Say what you want after `/company-os:ceo`, then keep talking in the same chat.

| You say | What happens |
|---|---|
| "How is the company doing?" | Status from the company records |
| "Hire two people in SEO" | New employees with reporting lines |
| "Work 9 to 6, spend at most $3 a day" | Sets working hours and limits |
| "Use haiku for social media, opus for developers" | Sets models |
| "Every day, draft one post" | A repeating duty |
| "Who is free right now?" | Busy and free agents, the queue, what waits for you |
| "Ask SEO and Design to discuss the launch" | A two-round meeting chaired by the CTO |
| "Audit our website's SEO" | CTO plans, an employee delivers a file, their manager reviews it |
| "Fix the login bug" | CTO plans, lead delegates, developer commits, lead reviews, QA tests |
| "Show me what needs approval" | Full detail, then your decision |
| "Add a rule: never deploy on Friday" | Shows the change, then saves it |
| "Remember that we launched a new plan" | Updates the knowledge base, keeping the old version |
| "Open the dashboard" | Starts the optional web dashboard on your computer |

Other commands: `/company-os:order`, `/company-os:autopilot`, `/company-os:standup`, `/company-os:status`,
`/company-os:remember`.

## Let the company work by itself

    /company-os:autopilot work 24 hours, spend at most 3 dollars a day

A small background scheduler then picks up queued orders, open tasks, questions and routines, and gives
each step to a free employee. Deciding what comes next uses no AI, so an idle company costs nothing.

- **Hours:** 24/7, or days and times (overnight shifts work).
- **Teamwork:** an employee can ask another department for work; the waiting task resumes when it arrives.
  Questions go along the reporting line.
- **Models:** for the company, a role, a department or one employee. The most specific choice wins.
- **Limits:** money per day and per run, runs per day, and daily limits per department or employee. They
  are based on the cost Claude Code reports (an estimate on a subscription). A run already started can
  finish, so a day can end slightly over.
- **Safety:** no popups appear, so each role gets a fixed list of tools and everything else is refused.
  Agents act only as themselves and cannot use CEO commands. **Unattended coding is off** until you turn
  it on: it lets agents change and run code in your project folder, so use only trusted code kept in git.
- **Stuck work stops:** two attempts without progress, or three failed reviews, block the task for you.

It works only while your computer is on and awake, and does not restart by itself after a reboot. It does
not invent work: give it orders or routines.

## Departments

BD & Sales, Business Analysis, Project Management, Design, Development, QA, DevOps, Video Editing,
Marketing, Social Media, SEO, HR, Accounts, Client Support, plus your own.

Eight agent roles do the work: CTO, department head, team lead, developer, QA engineer, specialist and
reviewer. Your employees are records; an agent takes an employee's name and role when there is work.
Each department has a playbook in [`departments/`](departments/).

## What it does not do

- **It needs your computer.** Nothing runs in a cloud: if the computer is off or asleep, the company stops.
- **It does not post, send, publish, pay or deploy.** Outside Development you get files: drafts,
  designs (HTML or SVG), audits, plans, scripts. You do the outside action yourself.
- **Video:** scripts, storyboards, captions and edit plans. Cutting video needs your own tools and footage.
- **Accounts** creates draft invoices only. It is not accounting, tax or legal advice.
- **AI makes mistakes**, including its reviewers. Check important work before using it.
- **It uses your Claude usage.** One small coding task can run five agents and use hundreds of thousands
  of tokens. 24-hour mode can use a lot. Set limits and start small.

## Where your company lives

| What | Where |
|---|---|
| Database | `~/.companyos/company.db` (back this up) |
| Readable memory files | `~/CompanyOS/memory/` (generated: editing them changes nothing) |
| Delivered work | `~/CompanyOS/work/task-<number>/` |

Nothing from your company is stored in this repository. What Claude reads while working is sent to
Anthropic as in any Claude Code session. Set `COMPANY_DB` and `COMPANY_HOME` to use other places, for
example to try CompanyOS without touching your real company.

## Safety

Enforced by the company tool: only the assignee submits work; code needs a real git commit and other
work a real file; reviews come from someone higher up; only QA finishes code; nobody approves their own
work; three failures block a task. Developer work time is measured from start to submit.

Enforced by a plugin hook (`hooks/guard.js`): hiring, approvals, rule changes and company creation
(`ceo-` commands) ask **you** to confirm and are refused to subagents. Company agents are also stopped
from rewriting the knowledge base or opening the database file.

**Limits:** the hook reads the command text, so it is not a sandbox. Agents that have a shell could do
things their instructions forbid. Keep Claude Code's permission prompts on, do not run this in bypass
mode, do not choose "always allow" for `ceo-` commands, and keep your code in git.

## Screenshots

All screenshots below use the built-in **sample data** (`npm run demo`, `demo@example.com` / `demo1234`).

| Sign in | Department: head, leads and teams |
|---|---|
| ![Sign in](docs/screenshots/login.png) | ![Development department](docs/screenshots/department.png) |

| Task board | A task's history: developer, review, QA |
|---|---|
| ![Task board](docs/screenshots/task-board.png) | ![Task history](docs/screenshots/task-history.png) |

**Automation:** hours, limits, models, who is busy or free, routines and every run.

![Automation page](docs/screenshots/automation.png)

| HR: everyone's work and time | Company profile and knowledge base |
|---|---|
| ![HR](docs/screenshots/hr.png) | ![Company](docs/screenshots/company.png) |

![Dark theme](docs/screenshots/dark.png)

## Optional dashboard

Ask for it in chat, or run `npm start` in this folder and open http://localhost:4400. It shows the
organisation, automation, departments, task board and history, HR, reports, meetings, approvals, sales, accounts and
the knowledge base. It listens only on your computer. Do not expose it to a network: it has one CEO
account, no HTTPS and no password reset.

On the Company page, **Analyze links with Claude** builds the knowledge base, and a daily update (while
the dashboard runs, when there is new activity) adds what the company learned. You can switch it off and
restore any earlier version. These use the Claude Code login on your computer. Set `CLAUDE_PATH` if the
`claude` program is not found.

`npm run demo` shows sample data at http://localhost:4401 (`demo@example.com` / `demo1234`).

## Roman Urdu

Is repo mein do plugin hain: **CompanyOS** aur **SoloCEO**. Dono mein se **sirf aik** install karein
([farq yahan dekhen](#which-edition-should-i-install)). Neeche CompanyOS ka tareeqa hai.

1. Claude Code, Node.js 24 ya us se naya (nodejs.org ka "LTS"), aur software banwana ho to git install karein.
2. Claude Code mein likhen:
   `/plugin marketplace add amanamirlhr/company-os` phir `/plugin install company-os@company-os`
3. Nayi chat kholen aur likhen:
   `/company-os:start meri company ka naam ... hai, hum ... kaam karte hain, website ...`
4. Aap se aik "haan" aur aik permission li jayegi. Company ban jayegi.
5. Phir `/company-os:ceo` ke baad aam zaban mein kaam batayen. Dashboard sirf marzi par hai.

Company khud bhi chal sakti hai: `/company-os:autopilot subah 9 se shaam 6 tak chalo, roz zyada se zyada
3 dollar` (ya "24 ghante"). Aap model aur kharch ki hadd bhi chun sakte hain. Computer on hona zaroori hai.
Kuch bhi post, send, deploy ya payment nahi karti. Claude usage kharch hota hai, is liye hadd lagayen.

## SoloCEO: the instructions-only edition

[`solo-ceo/`](solo-ceo/) is a lighter edition made only of skills and agents. The company is saved as
Markdown files and the optional dashboard is a Claude artifact. It has no scheduler or spending limits,
and its rules are instructions, not code. Install it **instead of** CompanyOS
([compare the two](#which-edition-should-i-install)):

    /plugin marketplace add amanamirlhr/company-os
    /plugin install solo-ceo@company-os

## Develop

    npm test
    claude --plugin-dir .

## License

MIT. This is a community project, not made or endorsed by Anthropic.
