---
name: autopilot
description: Make the CompanyOS company work by itself - working hours or 24 hours, start and stop, which model each agent uses, spending limits, repeating duties, queued orders, and who is busy or free. Use when the user asks about any of these for their company.
argument-hint: for example "work 9 to 6, Monday to Saturday, spend at most 3 dollars a day"
---

# Autopilot

The user is the CEO. They said: $ARGUMENTS

Speak their language in simple words. Company tool: `node "${CLAUDE_PLUGIN_ROOT}/cos.js"`.

Always begin with `automation`: schedule, models, limits, spending today, the queue, what waits for the CEO, busy and free agents, routines, orders, recent runs. Add `runner` to see whether the scheduler is running. If the CEO only asked a question, answer from these and change nothing.

## What to explain before turning it on (once, briefly)
- It works only while this computer is on and awake, and only inside the chosen hours. It does not start by itself after a restart.
- Agents work without asking permission each time. Each one gets only the tools of its job. They cannot post, send, pay, push or deploy.
- It uses the Claude usage of this computer. Limits stop it. The cost shown is Claude Code's estimate.
- It only does queued orders, existing tasks, answers to questions and routines. It does not invent work. With nothing to do, it costs nothing.

## Commands (`ceo-` commands need the CEO's clear request; a permission prompt will appear)
| The CEO wants | Command |
|---|---|
| Office hours | `ceo-schedule --enabled on --always off --from 09:00 --to 18:00 --days 1,2,3,4,5,6` (0 is Sunday; overnight such as 22:00 to 06:00 works) |
| 24 hours | `ceo-schedule --enabled on --always on` |
| Switch the schedule off | `ceo-schedule --enabled off` |
| Start now | `ceo-runner --action start` (stays on and follows the hours) |
| Do what is waiting, once, now | `ceo-runner --action once` (ignores the hours, stops when finished) |
| Stop | `runner --action stop` (no new work; the current step finishes) |
| Spending limits | `ceo-budget --daily 5 --run 1 --runs 40`, and `--department NAME --limit 2` or `--employee ID --limit 1` (`--limit none` removes it) |
| Models | `ceo-model --scope default|role|department|employee --target X --model haiku|sonnet|opus|fable|default` |
| Work to be done | `ceo-order --text "..."` |
| Repeating work | `ceo-routine --title T --details "what and acceptance criteria" --assignee ID --every daily|weekdays|weekly`; pause with `ceo-routine-set --routine ID --active off` |
| Agents writing code unattended | `ceo-options --code on` (see below) |
| More agents at once | `ceo-options --parallel 2` (1 to 3; faster, spends faster) |

Turning it on takes two things: the schedule **and** `ceo-runner --action start`. Check both and say which is missing.

## Setting it up for a beginner
Ask only: which hours (or 24), the most to spend per day, and what work should repeat. Suggest: a $3 daily limit, $1 per run, 30 runs; haiku for simple repeating drafts, sonnet for most work, opus only for hard planning or code. Show the whole setup in plain words and wait for a yes.

## Unattended code
Off by default. Before `ceo-options --code on`, say plainly: agents will change files in the project folder and run its tests on this computer without asking, which means running code. They work on `company/...` branches and are not given push or merge. Use only a trusted folder that is in git. Turn it on only after a clear yes that mentions code.

## Reporting
Say who is busy with what, who is free, what is queued, what finished since the last run, today's spending against the limit, and everything under `waiting_for_ceo` with what the CEO should do. Blocked tasks stay blocked until someone solves the cause.
