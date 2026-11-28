# Dashboard specification

## Data model
One document per record. Every field is plain text or a number unless noted.

| Collection / document | Fields |
|---|---|
| `meta/company` | `name`, `about`, `ceo`, `updated` (ISO time) |
| `meta/knowledge` | `knowledge`, `rules` |
| `employees/E1` | `name`, `level`, `department` ("" for the CTO), `reportsTo` (ID or "CEO") |
| `tasks/T-001` | `title`, `status`, `priority`, `department`, `assignee` (ID), `details`, `waitingFor`, `history` (list of `{at, by, step, note}`), `updated` |
| `approvals/A-1` | `title`, `detail`, `requestedBy`, `status` |
| `meetings/<id>` | `date`, `title`, `participants`, `decisions`, `disagreements`, `notes` |
| `reports/<id>` | `date`, `from`, `to`, `text` |
| `meta/activity` | `items` (list of `{at, who, what}`, newest first, at most 100) |
| `inbox/<id>` | Written by the page: `type` (`order`, `decision`, `note`), `ref`, `decision`, `text`, `at`, `state` (`new`, `done`), `result` |

## Views
Navigation with these views. Keep each in the page; show counts where useful.
1. **Overview:** tiles (employees, open, in review or testing, blocked, done, approvals waiting); "needs your attention" (pending approvals, blocked tasks with reasons); workload by department as stacked bars (open, blocked, done) with text values and a legend; tasks by status; latest activity.
2. **Team:** the reporting tree from the CEO down, collapsible, each person with current task and Free, Working, In review or Blocked.
3. **Departments:** a card per staffed department with people, workload and tasks.
4. **Tasks:** a board by status, with department and employee filters and search. Opening a task shows details, acceptance criteria and its full history.
5. **Approvals:** full detail; Approve and Reject, each with an in-page confirm step. A click writes an `inbox` entry. Show "sent, will be applied in your next chat". Do not change the approval itself.
6. **Give an order:** a text box that writes an `inbox` order, with the list of entries and their state.
7. **Meetings**, **Reports**, **Company** (about, knowledge, rules) with a box to send a note ("remember this") to the inbox.

## Behaviour
- Live: subscribe once to each collection and re-render. Keep the open view, filters and any typed text across updates.
- Do not wait for a server-confirmed snapshot from every collection before leaving the loading state: an empty collection may not give one. Show records as soon as they arrive, and drop any "loading" text once there is data.
- A count beside a view counts only that view's own entries (an approval decision is not a new order).
- Design the loading state, the empty state (say what will appear and which chat command fills it), the offline state after 10 seconds without data, and the case where the database is not available.
- Show when the data was last updated, and say that the page shows records and does not run work by itself.
- Treat every stored value as untrusted text: set it as text content, never as HTML.
- Status is shown with an icon and a word, never colour alone. Light and dark themes, usable on a phone without sideways page scrolling, keyboard friendly.
- No external requests, and no invented figures. Every number is computed from the data.
