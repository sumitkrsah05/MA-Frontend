# Swarn — Frontend Integration Guide

For the frontend team. This is everything needed to connect a web frontend to the
Swarn backend and to show the team's work, including its plan, properly.

- **Backend:** `webui/server.py` (FastAPI). Start it with `swarn web --no-open`.
- **Base URL:** `http://127.0.0.1:8765` by default (`--host`, `--port` change it).
- **Interactive schema:** `http://127.0.0.1:8765/docs`.
- **Reference client:** `webui/static/app.js` is a working client of every endpoint
  below. When this guide and that file disagree, the file is right; tell the backend team.

Contents: [1 Model](#1-the-model-in-one-page) · [2 Setup](#2-setup) ·
[3 Lifecycle](#3-the-lifecycle-of-one-message) · [4 REST](#4-rest-reference) ·
[5 WebSocket](#5-the-websocket) · [6 Plan](#6-the-plan) · [7 Cards](#7-cards-approvals-questions-decisions) ·
[8 Steering](#8-steering-a-run) · [9 Events](#9-the-event-catalogue) ·
[10 State](#10-client-state-and-reconnection) · [11 Design](#11-design-direction) ·
[12 Checklist](#12-acceptance-checklist) · [13 Limits](#13-known-limits)

---

## 1. The model in one page

A person sends a **message** in a **conversation**. Each message starts one **run**.

1. The **lead** (an agent called `general_assistant`) reads the message first.
2. The lead does one of three things:
   - answers the message itself (no team, no plan);
   - asks the person a question (a **card**);
   - writes a **plan** and hands the work to **specialists**.
3. Specialists do the plan's **steps**. Each specialist writes its own **checklist** for
   its step and ticks it off as it goes.
4. Anything with a side effect (running code, writing a file) stops and waits for the
   person's approval (a card).
5. The run ends with an answer, a failure with a reason, or a question it is waiting on.

Three rules shape the UI:

| Rule | What it means for the frontend |
|---|---|
| The server is the source of truth | Never compute run state from guesses. Render what the server sends; refetch on reconnect. |
| One run at a time | A second message while a run is working returns `409`. Disable Send while `is_running`. |
| Nothing is approved by silence | An unanswered card times out and is declined. Cards must be impossible to miss. |

---

## 2. Setup

### Run the backend

```bash
source .venv/bin/activate
swarn web --no-open            # http://127.0.0.1:8765
```

### Cross-origin access

A frontend on its own dev server is a different origin. The backend allows the origins
listed in `SWARN_CORS_ORIGINS` (comma separated, in `.env`):

| Value | Effect |
|---|---|
| unset | `http://localhost:3000` and `http://127.0.0.1:3000` are allowed |
| `https://app.example.com,http://localhost:5173` | exactly those origins |
| empty string | no cross-origin access |

A wildcard (`*`) is ignored on purpose: this API runs code on the host machine.
Restart the backend after changing it.

The alternative is a dev-server proxy, which needs no CORS at all. Proxy both `/api`
and `/ws` (the WebSocket needs `ws: true` in Vite, or a `rewrites` entry plus a direct
`ws://` URL in Next.js, since Next rewrites do not proxy WebSocket upgrades).

### Configuration the frontend needs

```ts
const API = process.env.NEXT_PUBLIC_SWARN_API ?? "http://127.0.0.1:8765";
const WS  = API.replace(/^http/, "ws") + "/ws";
```

There is no authentication. See [Known limits](#13-known-limits) before deploying
anywhere other than a developer's machine.

---

## 3. The lifecycle of one message

```
POST /api/conversations                       → { id }                  (once per chat)
POST /api/upload                (optional)    → { data_dir, files }     (attachments)
POST /api/conversations/{id}/messages         → { conversation, run }   (starts the run)

        WebSocket /ws  (already open)
        ├─ run              run summary changed (status, pending cards, routing)
        ├─ plan             the plan document changed              ← draw the plan from this
        ├─ event            one thing happened (tool call, text…)  ← draw the activity log
        ├─ request          a card needs the person                ← show it, demand attention
        ├─ request.resolved a card was answered or timed out
        └─ note             a line for the transcript (catch-up after a resume)

POST /api/runs/{run_id}/answer                answer a card
POST /api/runs/{run_id}/pause|resume|inject|switch|cancel     steering

        … until a `run` frame arrives with is_running: false

GET  /api/conversations/{id}                  the finished turn: summary, outcome, plan
GET  /api/runs/{run_id}/report                outcome, why it ended, files, confidence
```

---

## 4. REST reference

All bodies are JSON. Errors are `{ "detail": "<sentence>" }` with these codes:

| Code | Meaning | What to do |
|---|---|---|
| `404` | unknown conversation or run | A run id from before a server restart is gone. Use the conversation's stored turn. |
| `409` | wrong moment (a run is already working; nothing is pending; run not running) | Show `detail` as a toast. Do not retry automatically. |
| `422` | bad input | Show `detail` beside the control that caused it. |

### Meta and settings

| Route | Returns / takes |
|---|---|
| `GET /api/meta` | `{version, settings, specialists[], specialist_roles, workspace, current_run}`. Call once at start. |
| `GET /api/settings` | the settings object below |
| `PUT /api/settings` | any subset of `{model, max_iterations, effort, pattern, yolo, memory, verbose}`; returns the new settings |

```jsonc
// settings
{ "model": "…", "endpoint": "https://…/v1", "max_iterations": 30,
  "effort": "medium", "effort_levels": ["low","medium","high"],
  "yolo": false,                      // auto-approve: skips EVERY approval card. See section 7.
  "pattern": "auto", "patterns": ["auto","direct","single","sequential","parallel","conditional","conversation"],
  "memory": true, "memory_note": "namespace default", "verbose": false }
```

```jsonc
// one entry of meta.specialists — use it for names, avatars and the team page
{ "name": "analyst", "title": "Analyst", "group": "analysis",
  "description": "…", "capabilities": ["…"], "source": "builtin", "roles": ["analyst"], "core": true }
```

### Conversations

| Route | Notes |
|---|---|
| `GET /api/conversations` | `{conversations: [{id, title, created, updated, turns, last_status}], current_run}` newest first |
| `POST /api/conversations` | creates one; also clears the team's short-term memory |
| `GET /api/conversations/{id}` | `{id, title, messages[], runs{}}`. `runs` holds live summaries for runs still in memory |
| `PATCH /api/conversations/{id}` | `{title}` |
| `DELETE /api/conversations/{id}` | `409` while its run is working |
| `POST /api/conversations/{id}/messages` | starts a run; body below |

```jsonc
// POST …/messages
{ "text": "analyze sales.csv and show me what stands out",   // required
  "data_dir": "/abs/path/from/upload",     // optional, from POST /api/upload
  "attachments": [{ "name": "sales.csv", "size": 1234, "path": "uploads/…/sales.csv" }],
  "pattern": null,                         // optional: force a team shape
  "specialists": [],                       // optional: name the team outright (no lead, no plan text)
  "mode": null }                           // optional coding mode: ask | plan | edit | review
// → { "conversation": {…}, "run": <run summary> }
```

Leave `pattern`, `specialists` and `mode` empty for normal use. The lead decides.

A **message** in a conversation:

```jsonc
// role: "user"
{ "id": "…", "role": "user", "text": "…", "ts": 1765100000.0, "attachments": [], "data_dir": null }

// role: "assistant" — one per run
{ "id": "…", "role": "assistant", "run_id": "ab12cd34ef56", "ts": …, "started": …,
  "status": "running",            // then: complete | failed | cancelled | awaiting_*
  "outcome": "complete",          // set when the run ends
  "summary": "…markdown…",        // the answer. Render as Markdown.
  "error": null, "why": null,     // on failure: why = { text, chain[] }
  "usage": { "input_tokens": 0, "output_tokens": 0, "calls": 0 }, "elapsed_s": 41.2,
  "routing": { "pattern": "sequential", "specialists": ["analyst"], "reason": "…", "source": "lead" },
  "plan": { … },                  // the plan document as it ended (section 6)
  "pending": null, "artifacts": { … } }
```

`message.plan` is what makes a past turn show its plan after a page reload or a server
restart, when the live run no longer exists.

### Runs

A **run summary** appears in `run` frames and most run responses:

```jsonc
{ "id": "ab12cd34ef56", "conversation_id": "…", "message_id": "…",
  "status": "running", "is_running": true, "outcome": null, "summary": null, "error": null,
  "n_events": 57, "started": …, "finished": null, "paused_at": null,
  "estimate": { "elapsed_s": 12.4, "steps_total": 3, "steps_done": 1, "estimated_remaining_s": 24.8,
                "usage": { … }, "cost": null },
  "usage": { "input_tokens": 0, "output_tokens": 0, "calls": 0 },
  "routing": { "pattern": "lead", "specialists": ["general_assistant"], "reason": "…" },
  "running_agents": ["analyst"],
  "pending": [ <card>, … ],        // cards waiting right now (section 7)
  "catch_ups": [] }
```

| Route | Notes |
|---|---|
| `GET /api/runs/{id}?since=N` | summary + `events` from index N + `plan_state` (the plan document) + `plan` (plain text, legacy) + `story` |
| `GET /api/runs/{id}/plan` | **the plan document** (section 6) |
| `POST /api/runs/{id}/answer` | answer a card (section 7) |
| `POST /api/runs/{id}/pause` · `/resume` · `/inject` · `/switch` · `/cancel` | steering (section 8) |
| `POST /api/runs/{id}/agents/{name}/cancel` | stop one specialist, keep the run |
| `GET /api/runs/{id}/report` | `{run, result, attribution, confidence, story, files[], answers[]}` for a results view |
| `GET /api/runs/{id}/trace` · `/graph` | developer trace text; a Mermaid flowchart of who handed to whom |
| `GET /api/runs/{id}/files` | `{files: [{path, size, mtime}]}` changed during the run |

### Files and history

| Route | Notes |
|---|---|
| `POST /api/upload` | `multipart/form-data`, field `files` (repeatable). Returns `{data_dir, relative_dir, files[]}`. Pass `?batch=<relative_dir's last part>` to add to the same batch |
| `GET /api/workspace/file?path=…` | download one workspace file (paths from `files[]`, or a step's `handoff`) |
| `GET /api/history?n=30` · `GET /api/history/{session_id}` | past sessions; one session's full log as text |
| `GET /api/changes` | `{text}`: files the team wrote, the diff, validation results |

---

## 5. The WebSocket

Open one socket to `/ws` for the whole app. The client sends nothing; it only reads.
Every frame is one JSON object with a `kind`:

| `kind` | Payload | Use it to |
|---|---|---|
| `hello` | `{version, current_run}` | first frame; adopt `current_run` if there is one |
| `run` | `{run}` (a run summary) | replace the stored summary; this is how status and `pending` change |
| `plan` | `{run_id, plan}` | replace the stored plan document (section 6) |
| `event` | `{run_id, status, text, event}` | append to the activity log; `text` is a ready-made sentence |
| `request` | `{run_id, request}` | a new card |
| `request.resolved` | `{run_id, request}` | remove that card (`request.via` says how: `browser`, `timeout`, `cancelled`) |
| `note` | `{run_id, text}` | a system line for the transcript |

Rules:

- **Reconnect** with backoff (1 s doubling to 15 s). On every (re)connect, refetch the open
  conversation, and for a live run `GET /api/runs/{id}?since=<events you have>` to fill the gap.
- **Do not depend on having seen every frame.** `run` and `plan` frames are complete
  documents; `event` frames are an append-only log you can always refetch.
- An `event` frame's `event.data.result` on `agent.completed` / `agent.failed` can be
  large. Ignore it; use the run summary and the conversation message instead.

---

## 6. The plan

This is the part to get right. The backend reduces the whole event stream into **one
document** and sends it complete on every change. The frontend never works out step
state from raw events.

**Sources, all the same shape:**

| When | Where |
|---|---|
| live, on every change | WebSocket frame `kind: "plan"` |
| on load or reconnect | `GET /api/runs/{id}/plan` (or `plan_state` in `GET /api/runs/{id}`) |
| a past turn, run gone | `message.plan` in the conversation |

### The document

```jsonc
{
  "run_id": "ab12cd34ef56",
  "version": 14,                  // goes up on every change. Keep the highest; drop older frames.
  "updated": 1765100000.0,
  "state": "running",             // see the state table
  "has_plan": true,               // false: the lead answered alone. Draw no plan.
  "current_stage": 1,
  "progress": { "done": 1, "total": 3, "percent": 33, "running": ["analyst_2"] },
  "stages": [{
    "index": 1,
    "pattern": "sequential",      // single | sequential | parallel | conversation
    "source": "lead",             // lead: planned · hint/caller: the user named the team · workflow: a coding mode
    "intent": "A two-page regional sales report for the board.",
    "requirements": ["PDF, two pages", "Q2 only"],
    "answers": [{ "header": "Format", "question": "Which format?", "answer": "PDF" }],
    "text": "Plan (sequential): …",         // the plan as plain text, for copy or a fallback
    "switched_from": [],
    "steps": [{
      "id": "analyst",            // unique in its stage. Use as the React key.
      "index": 1,
      "specialist": "analyst",    // look up title/description in meta.specialists
      "objective": "Profile sales.csv and find what moved in Q2.",
      "deliverable": "Figures per region, as a dataset and a summary.",
      "status": "completed",      // see the status table
      "attempts": 1,              // > 1: the step was retried
      "started": 1765099950.1, "finished": 1765099991.3, "duration_s": 41.2,
      "checklist": {              // null until the specialist publishes its own steps
        "completed": 4, "total": 4,
        "items": [{ "title": "Load the file", "status": "done" },      // done | active | pending
                  { "title": "Summarise by region", "status": "done" }]
      },
      "activity": null,           // while running: { "tool": "run_python", "ts": … }
      "tool_calls": 7,
      "handoff": "handoffs/analyst-….md",   // a workspace file: the specialist's written result
      "follow_up": null,          // work it says someone else still has to do
      "summary": "North leads on revenue…", // short result text, may be null
      "error": null, "retry_reason": null
    }]
  }]
}
```

### `state` (the whole run)

| `state` | Meaning | Show |
|---|---|---|
| `idle` | nothing yet | nothing |
| `lead` | the lead is reading the request | a quiet line: "Reading your request…" |
| `running` | specialists are working the plan | the plan, live |
| `reviewing` | a round finished; the lead is reading the results before the next | "Reviewing the results…" above the plan |
| `awaiting` | stopped for the person | the plan, with the waiting step marked; the card is the call to action |
| `complete` | finished | the plan, collapsed by default once the answer is shown |
| `failed` · `cancelled` | stopped | the plan with the failed step open and its `error` visible |

### `status` (one step)

| `status` | Meaning | Visual |
|---|---|---|
| `pending` | not started | hollow marker, muted text |
| `running` | working now | accent colour, animated marker, show `activity.tool` and a live timer |
| `awaiting` | waiting for the person | warning colour, static "paused" marker |
| `completed` | done | success tick, show `duration_s` |
| `failed` | ended in error | danger colour, show `error` |
| `cancelled` | stopped by the person or the run | muted, struck or dimmed |
| `blocked` | cannot start because an earlier step failed | muted, with "blocked" |

A step never moves backwards within a frame sequence except when it is retried
(`attempts` goes up and it returns to `running`).

### How to show it

**Where.** Put the plan in two places, both drawn from the same stored document:

1. **In the conversation, inside the assistant's turn**, above the answer. This is the
   primary view. It is expanded while the run works and collapses to a one-line summary
   ("Plan · 3 of 3 steps · 1m 12s") when the run completes. The person can reopen it.
2. **In the side panel (inspector), as the Plan tab**, always expanded, for the focused run.

**Layout by `pattern`.** The shape of the plan should be visible at a glance:

| Pattern | Layout |
|---|---|
| `single` | one step card, no connector |
| `sequential` | a vertical timeline: steps top to bottom, joined by a rail; the rail fills as steps complete |
| `parallel` | steps side by side in a row (wrap on narrow screens) under a "running in parallel" label, with a merge line beneath |
| `conversation` | participants as a row of avatars; the speaking one is highlighted; a step goes `running` again on each of its turns |

**A step card contains, in this order:**

1. Status marker, specialist title (from `meta.specialists`), a small pattern-neutral index.
2. `objective` as the main line.
3. `deliverable` as a muted line starting "Hands back:".
4. While `running`: the current `activity.tool` in monospace, and elapsed time ticking from `started`.
5. The **checklist**: one row per item. `done` rows are ticked and muted; the `active` row
   is emphasised; `pending` rows are muted. Show `completed / total` as a thin progress bar
   on the card.
6. When done: `duration_s`, `tool_calls`, and a link "Read the hand-off" to
   `GET /api/workspace/file?path=<handoff>` (it is Markdown).
7. When `attempts > 1`: a small "attempt 2" badge; `retry_reason` in a tooltip.
8. When `failed`: `error` in the danger colour, never truncated to nothing.

**Above the steps (the plan header):** the `pattern` badge, the `intent` sentence, the
overall progress bar from `progress.percent`, and, collapsed behind "Details", the
`requirements` list and the `answers` the person gave.

**Several stages.** Usually there is one. When there are more, the lead planned in
rounds. Show each stage as its own block titled "Round 1", "Round 2", oldest first.
Earlier rounds are finished and can be collapsed.

**No plan.** When `has_plan` is `false`, draw no plan component at all. During `lead`
show only the quiet reading line. Do not show an empty box or "No plan".

### Reference reducer

```ts
type PlanDoc = { run_id: string; version: number; state: string; has_plan: boolean; /* … */ };

const plans = new Map<string, PlanDoc>();

function onPlan(doc: PlanDoc) {
  const have = plans.get(doc.run_id);
  if (!have || doc.version > have.version) plans.set(doc.run_id, doc);   // newest wins
}

// frames:   if (f.kind === "plan") onPlan(f.plan)
// on load:  onPlan(await get(`/api/runs/${id}/plan`))
// history:  message.plan   (render directly; there is no live run)
```

Timers: compute a running step's elapsed time on the client from `started`
(`Date.now()/1000 - started`). `duration_s` in the document is only as fresh as the
last frame.

---

## 7. Cards: approvals, questions, decisions

A card is a request the run is blocked on. It arrives as a `request` frame and is also
listed in `run.pending` (use that on reload).

```jsonc
{ "id": "9f8e7d6c5b4a",
  "kind": "approval",              // approval | questions | escalation | input
  "question": "approve run_python …\n<the full code>",
  "options": ["yes", "no"], "default": "no",
  "tool": "run_python", "input": { "code": "…" },
  "risk": "high",                  // low | medium | high
  "agent": "analyst", "created": 1765100000.0,
  "form": { … } }                  // only for kind: "questions"
```

Answer with `POST /api/runs/{run_id}/answer`:

| Card `kind` | Show | Body to send |
|---|---|---|
| `approval` | who (`agent`), what (`tool`), the full operation (`question`, monospace, scrollable), a `risk` badge | `{request_id, approved: true}` or `{request_id, approved: false, note: "why"}` |
| `escalation` | the question, Approve / Reject | `{request_id, approved: true|false, note}` |
| `questions` | the form (below) | `{request_id, answer: "<JSON string>"}` |
| `input` (`id: "session"`, `stateless: true`) | the question text and a text box; the run has stopped and this restarts it | `{request_id: "session", answer: "text"}` |

A declined approval with a `note` is delivered to the agent as a correction, so make
the note field obvious on decline.

**Approve all** (`{request_id, approved: true, approve_all: true}`) turns on auto-approve
(`settings.yolo`) for this and later runs. It skips every approval card, high-risk ones
included. Put it behind a confirm step, and show a persistent indicator while it is on.

### The question form (`kind: "questions"`)

```jsonc
"form": {
  "title": "2 questions for you",
  "note": "Pick an option or type your own answer. …",
  "timeout_s": 300,
  "questions": [{
    "id": "q1", "index": 1, "header": "Format",
    "question": "Which format should the report be in?",
    "type": "single",              // single → radios · multi → checkboxes · text → a text box only
    "risk": "low",                 // high: always shown, even with auto-approve on
    "allow_text": true,            // a typed answer replaces the selection
    "recommended": "PDF",
    "options": [{ "label": "PDF", "description": "…", "recommended": true },
                { "label": "Word", "description": "…", "recommended": false }]
  }]
}
```

Send all answers in one call. `answer` is a **JSON string**:

```ts
answer: JSON.stringify({ answers: { q1: { selected: ["PDF"], text: "" },
                                    q2: { selected: [], text: "under two pages" } } })
```

| Situation | Send |
|---|---|
| "Use the suggested answers" button | `JSON.stringify({ dismissed: true })` |
| the idle clock ran out | `JSON.stringify({ answers: {…what was filled…}, timeout: true })` |

Run the idle clock in the browser: start at `timeout_s`, restart it on any input in the
card, show the countdown, and send the timeout reply when it reaches zero. The run then
stops and waits; nothing is guessed.

### Making cards impossible to miss

- Render the card inline in the active turn **and** pin a compact copy above the composer.
- Scroll it into view, move keyboard focus to its primary action, and change the tab
  title ("● Swarn — needs your approval") until it is answered.
- High risk: danger-coloured border and badge; never a pre-focused Approve button.
- After answering, replace the card with a one-line record ("You approved run_python · 14:02").

---

## 8. Steering a run

Show a steering bar while `run.is_running`.

| Action | Call | Notes |
|---|---|---|
| Pause | `POST …/pause` | takes effect at the agent's next checkpoint, not instantly. Show "pausing…" until `paused_at` is set |
| Resume | `POST …/resume` | returns `catch_up`: a sentence about what happened. Show it in the transcript |
| Add a note | `POST …/inject` `{note, kind: "requirement"}` | delivered at the working agent's next step, without stopping it |
| Switch shape | `POST …/switch` `{pattern}` | finished steps are kept; the plan's `pattern` changes and `switched_from` records the old one |
| Cancel | `POST …/cancel` `{reason}` | every agent stops at its next checkpoint; open cards are released |
| Stop one agent | `POST …/agents/{name}/cancel` | from a chip in `run.running_agents` |

All return the new run summary. `409` means the run is no longer running.

---

## 9. The event catalogue

`event` frames feed the **activity log** (what is happening, step by step). Each frame:

```jsonc
{ "kind": "event", "run_id": "…", "status": "running",
  "text": "…",                                   // a ready-made sentence describing the event
  "event": { "id": "…", "type": "tool.call", "agent": "analyst", "parent": "sequential",
             "step": 3, "ts": 1765100000.0, "data": { "tool": "run_python", "input": { … } } } }
```

| `event.type` | `data` worth using | Show as |
|---|---|---|
| `agent.text` | `text` | the agent's words, Markdown. For the lead answering alone this **is** the answer |
| `agent.thinking` | `text` | collapsed "Thinking" block, expandable |
| `tool.call` | `tool`, `input` | a tool row; pair it with the next `tool.result` from the same agent |
| `tool.result` | `result` (preview), `is_error`, `duration_ms`, `chars`, `lines` | the result under its call, folded past ~8 lines |
| `tool.blocked` | `tool`, `reason` | a muted "not run" row |
| `hitl.approval.requested` / `.resolved` | `tool`, `approved`, `risk` | a compact record line (the card itself comes from `request`) |
| `hitl.input.requested` / `.received` | `question`, `answer` | record line |
| `orchestration.plan` | — | nothing here: the plan component covers it |
| `orchestration.step.started` | `step`, `assignee`, `goal` | a section divider in the log, in the specialist's colour |
| `orchestration.handoff` | `from`, `to` | "analyst → coder" line |
| `orchestration.step.retry` | `index`, `attempt` | warning line |
| `orchestration.pattern_switched` | `from`, `to` | system line |
| `orchestration.conflict` | `summary` | warning line |
| `policy.correction` | `tool`, `error_kind`, `attempt`, `max` | small "self-correcting (1 of 3)" note |
| `policy.guardrail` | `findings` | warning: suspicious content in a tool result |
| `policy.doom_loop` · `policy.budget` | `text` | warning line |
| `control.note` | `note` | "Your note was delivered" |
| `progress` | `text` | plain system line |
| `agent.paused` / `agent.resumed` | `catch_up` | system line |
| `agent.completed` / `.failed` / `.cancelled` / `.awaiting` | `outcome`, `summary`, `reason` | end-of-agent line. Ignore `data.result` |

Hide by default (show only in a "verbose" or developer view): `model.call.started`,
`model.call.finished`, `step.started`, `usage`, `task.updated`, `context.compacted`,
`orchestration.work.progress` (the plan component already shows it).

Group the log by `event.agent`. An event whose `parent` is `null` is the run itself.

---

## 10. Client state and reconnection

Keep four maps, all keyed by run id, all replaced wholesale by server data:

| Store | Filled by | Notes |
|---|---|---|
| `runs` | `run` frames, message responses, `hello.current_run` | the summary object |
| `plans` | `plan` frames, `GET …/plan` | keep the highest `version` |
| `events` | `event` frames, `GET /api/runs/{id}?since=N` | append-only; de-duplicate on `event.id` |
| `pending` | `run.pending`, `request` / `request.resolved` | de-duplicate on `request.id` |

On page load:

1. `GET /api/meta` → settings, specialists, `current_run`.
2. `GET /api/conversations` → the sidebar.
3. `GET /api/conversations/{id}` → messages. For each assistant message: if its `run_id`
   is in the response's `runs`, the run is live (fetch `GET /api/runs/{id}` for events and
   `plan_state`); otherwise render from the message alone, including `message.plan`.
4. Open `/ws`.

On reconnect, repeat step 3 for the open conversation.

---

## 11. Design direction

The goal is a product that feels finished and trustworthy, reached **without changing
the current design language**. Keep the existing layout (sidebar · conversation ·
inspector), colours, type and component shapes. Everything below is additive or a
refinement of what is there.

### Keep

- The three-column layout and its responsive collapse.
- The existing colour tokens (`--accent`, `--ok`, `--warn`, `--bad`, `--muted`, `--border`,
  `--panel`) and light/dark support. New components use these tokens only; no new hues.
- The existing card, badge, button and tab styles. The plan and cards reuse them.

### Raise

| Area | Do |
|---|---|
| **State for everything** | Every view has designed loading, empty, error and offline states. No blank panels, no raw error strings without context. Use skeleton rows for loading, never a lone spinner for more than a second. |
| **Liveness** | While a run works there is always exactly one visible sign of what is happening now: the running step's marker and tool name. A run that looks frozen is the worst failure this UI can have. |
| **Status vocabulary** | One icon + one colour + one word per status, identical in the plan, the log, badges and the sidebar. Never colour alone: pair it with an icon or label. |
| **Motion** | 150–200 ms ease-out for state changes (a step completing, a card appearing, the progress bar growing). Animate the change, not the idle state; the only looping animation is the running marker. Honour `prefers-reduced-motion`: replace movement with instant changes. |
| **Density and rhythm** | A 4 px spacing scale. Consistent card padding. Long content (tool output, code, hand-offs) is folded with a clear "Show more", in monospace, with a copy button. |
| **Typography** | Answers and hand-offs render as proper Markdown (headings, tables, code blocks with syntax colour). Numbers in tables use tabular figures. Two weights, three sizes; hierarchy from weight and colour before size. |
| **The answer is the hero** | When a run completes, the answer is the most prominent thing in the turn. The plan collapses to one line, the log collapses to "N steps · N tool calls · 1m 12s". |
| **Failure is designed** | A failed run shows what failed, which step, why (`why.text`), and what the person can do next (retry, edit the request). Never a bare red box. |
| **Time** | Running steps show a live timer; finished ones a duration; messages a relative time with the exact time in a tooltip. |
| **Keyboard** | Enter sends, Shift+Enter is a new line. Cards are reachable and answerable by keyboard; Esc collapses panels; visible focus rings everywhere. |
| **Accessibility** | WCAG AA contrast in both themes. `aria-live="polite"` on the activity log and plan status; `role="alertdialog"` semantics for cards; `role="progressbar"` with values on progress bars. |
| **Perceived speed** | Show the person's message immediately on Send (optimistic), disable Send until the response, and virtualise the event log beyond a few hundred rows. Throttle re-renders from `event` frames to one per animation frame. |
| **Safety is visible** | Auto-approve on: a persistent banner. High-risk approvals: unmistakable. Cancel: always one click away while a run works. |

### Do not

- Do not recolour or restyle existing components to "modernise" them.
- Do not add decorative animation, gradients or illustrations that carry no state.
- Do not invent status names or progress numbers. Show what the server sends.
- Do not hide approvals behind a menu, a tab or a notification that can be dismissed.

---

## 12. Acceptance checklist

- [ ] A message can be sent; Send is disabled while a run works; a `409` shows as a toast.
- [ ] The lead answering alone shows the answer and no plan component.
- [ ] A planned run shows the plan the moment it is made, inside the turn and in the Plan tab.
- [ ] Steps move pending → running → completed live, with the running tool and a live timer.
- [ ] Each specialist's checklist appears and ticks off live.
- [ ] `sequential`, `parallel`, `single` and `conversation` plans each have their own layout.
- [ ] A multi-round plan shows "Round 1", "Round 2".
- [ ] A failed step shows its error; a retried step shows its attempt count.
- [ ] Reloading the page mid-run restores the plan, the log and any open card.
- [ ] After a server restart, past turns still show their answer and their plan.
- [ ] Approval, question (single, multi, text), escalation and stopped-run cards all work.
- [ ] The question form's idle clock counts down, resets on input and sends the timeout reply.
- [ ] Pause, resume (with catch-up), inject, switch, cancel and per-agent cancel all work.
- [ ] The socket reconnects on its own and the UI recovers without a manual reload.
- [ ] Light and dark themes, keyboard-only use and reduced motion all pass.

---

## 13. Known limits

| Limit | Consequence |
|---|---|
| No authentication | Anyone who can reach the port can run code through the team and read workspace files. Local use only until an auth layer or an authenticating reverse proxy is in front of it. |
| One user, one run at a time | Not a multi-user backend. Two browsers share the same conversations, settings and run. |
| Live runs are in memory | After a server restart, run endpoints for old run ids return `404`. Conversations (with each turn's answer and plan) persist. |
| WebSocket has no origin check | CORS covers the REST API only. Do not expose the port to untrusted networks. |
| Milestones are not on the web | The phase loop (`/milestone`) exists only in the terminal UI and has no web endpoints yet. |
| Plan detail depends on the agents | `checklist` is `null` until a specialist publishes one; `summary` and `handoff` may be `null` on a failed step. Design for missing fields. |
