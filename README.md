# CompanyOS

**Run an AI company from Claude Code. Describe your business in one sentence, in your own language.**

CompanyOS is a Claude Code plugin. You are the CEO. It gives you a CTO, departments with named AI
employees, managers who review their work, a QA step for code, approvals that only you decide, and a
company memory you can read as plain files. A web dashboard is included and **optional**.

[Roman Urdu mein shuru karne ka tareeqa neeche hai](#roman-urdu).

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
| "Audit our website's SEO" | CTO plans, an employee delivers a file, their manager reviews it |
| "Fix the login bug" | CTO plans, lead delegates, developer commits, lead reviews, QA tests |
| "Show me what needs approval" | Full detail, then your decision |
| "Add a rule: never deploy on Friday" | Shows the change, then saves it |
| "Remember that we launched a new plan" | Updates the knowledge base, keeping the old version |
| "Open the dashboard" | Starts the optional web dashboard on your computer |

Other commands: `/company-os:order`, `/company-os:standup`, `/company-os:status`, `/company-os:remember`.

## Departments

BD & Sales, Business Analysis, Project Management, Design, Development, QA, DevOps, Video Editing,
Marketing, Social Media, SEO, HR, Accounts, Client Support, plus your own.

Eight agent roles do the work: CTO, department head, team lead, developer, QA engineer, specialist and
reviewer. Your employees are records; an agent takes an employee's name and role when there is work.
Each department has a playbook in [`departments/`](departments/).

## What it does not do

- **It does not work by itself around the clock.** Agents run when you give an order.
- **It does not post, send, publish, pay or deploy.** Outside Development you get files: drafts,
  designs (HTML or SVG), audits, plans, scripts. You do the outside action yourself.
- **Video:** scripts, storyboards, captions and edit plans. Cutting video needs your own tools and footage.
- **Accounts** creates draft invoices only. It is not accounting, tax or legal advice.
- **AI makes mistakes**, including its reviewers. Check important work before using it.
- **It uses your Claude usage.** One small coding task can run five agents and use hundreds of thousands
  of tokens. Start small.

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

## Optional dashboard

Ask for it in chat, or run `npm start` in this folder and open http://localhost:4400. It shows the
organisation, departments, task board and history, HR, reports, meetings, approvals, sales, accounts and
the knowledge base. It listens only on your computer. Do not expose it to a network: it has one CEO
account, no HTTPS and no password reset.

On the Company page, **Analyze links with Claude** builds the knowledge base, and a daily update (while
the dashboard runs, when there is new activity) adds what the company learned. You can switch it off and
restore any earlier version. These use the Claude Code login on your computer. Set `CLAUDE_PATH` if the
`claude` program is not found.

`npm run demo` shows sample data at http://localhost:4401 (`demo@example.com` / `demo1234`).

## Roman Urdu

1. Claude Code, Node.js 24 ya us se naya (nodejs.org ka "LTS"), aur software banwana ho to git install karein.
2. Claude Code mein likhen:
   `/plugin marketplace add amanamirlhr/company-os` phir `/plugin install company-os@company-os`
3. Nayi chat kholen aur likhen:
   `/company-os:start meri company ka naam ... hai, hum ... kaam karte hain, website ...`
4. Aap se aik "haan" aur aik permission li jayegi. Company ban jayegi.
5. Phir `/company-os:ceo` ke baad aam zaban mein kaam batayen. Dashboard sirf marzi par hai.

Company khud 24 ghante nahi chalti. Woh aap ke hukam par kaam karti hai. Kuch bhi post, send, deploy ya
payment nahi karti. Aap ka Claude usage kharch hota hai, is liye chhote kaam se shuru karein.

## Develop

    npm test
    claude --plugin-dir .

## License

MIT. This is a community project, not made or endorsed by Anthropic.
