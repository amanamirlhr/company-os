# Company memory

Everything lives in a `SoloCEO/` folder inside the folder the user is working in. These files are the
only source of truth. The dashboard is a copy. Use only the `SoloCEO/` folder directly inside the working folder.
Another one found elsewhere belongs to a different company: never read or change it.

| File | Content |
|---|---|
| `company.md` | Name, one paragraph about, links, today's date created |
| `knowledge.md` | What the company does; products and services; customers; pricing; how it works; technology; brand voice; online presence; not found |
| `rules.md` | Numbered CEO rules. Only changed when the CEO asks |
| `team.md` | One table: `ID`, `Name`, `Level` (cto, hod, lead, senior, mid, junior, intern), `Department`, `Reports to` (an ID, or CEO). IDs are E1, E2, ... and are never reused. The CTO is E1, department `-`, reports to CEO. A department's only employee is `mid` and reports to the CTO |
| `tasks/T-001.md` | One file per task (format below) |
| `work/T-001/` | Files delivered for that task |
| `approvals.md` | Entries `A-1`: title, detail, requested by, status (pending, approved, rejected), decided on |
| `meetings/YYYY-MM-DD-topic.md` | Participants, discussion, decisions, disagreements, actions, questions for the CEO |
| `reports/YYYY-MM-DD-name.md` | A report: from, to, text |
| `activity.md` | One line per event, newest at the bottom: `date | who | what` |
| `dashboard.md` | The dashboard link, if the CEO created one |

## When the company is created
Create `company.md`, `knowledge.md`, `rules.md`, `team.md`, `approvals.md` (heading `# Approvals` only) and `activity.md`. Folders and other files appear when first needed. AI employees get made-up first names; that is the one thing that may be invented. Write the CEO's reply language into `rules.md`.

Dates are `YYYY-MM-DD`. Use today's date from your context; if you do not know it, ask whoever started you.

## Task file

```
# T-001: Title
- Status: todo
- Priority: medium (low, medium, high or urgent)
- Department: SEO
- Assigned to: E4
- Assigned by: E1
- Waiting for: none

## Details and acceptance criteria
...

## History
- 2026-01-01 | E1 | created | why this task exists
- 2026-01-01 | E4 | submitted | what was done, how it was checked, file or commit
- 2026-01-01 | E2 | review pass | what was verified
```

Statuses: `todo`, `in_progress`, `review`, `testing` (code only), `blocked`, `done`.

## Rules for every change
- Non-code: `todo` → `in_progress` → `review` → `done`. Code: `review` → `testing` → `done`.
- The reviewer is above the author in `team.md`. Only a QA employee moves code from `testing` to `done`. Nobody reviews their own work.
- A failed review or test returns the task to `todo` with exact fixes. After three failures set `blocked`.
- Every change adds a History line and an `activity.md` line. Never rewrite or delete history. History step names: `created`, `delegated`, `started`, `submitted`, `review pass`, `review fail`, `test pass`, `test fail`, `blocked`, `unblocked`.
- Submitting needs real evidence: a file that exists in `work/T-.../`, or a real git commit for code.
- Never save passwords, keys or private personal data in any file.
