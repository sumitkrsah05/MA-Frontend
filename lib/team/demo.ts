/**
 * A sample backend that lives in the page. It speaks the same REST paths and
 * emits the same frames as the Swarn team backend (docs/inte.md), from scripted
 * runs, so every plan layout, card and steering control can be seen with no
 * server. Nothing here calls a model: all of it is canned.
 *
 * What a message does is picked from its words (see `pickScript`).
 */

import { TeamApiError, type ConnStatus, type Transport } from "./transport";
import type {
  AnswerBody,
  AssistantMessage,
  Card,
  Conversation,
  Frame,
  Meta,
  PlanDoc,
  PlanStage,
  PlanStep,
  RunSummary,
  Settings,
  Specialist,
  TeamEvent,
  UploadResult,
  UserMessage,
} from "./types";

const now = () => Date.now() / 1000;
const uid = () => Math.random().toString(16).slice(2, 14).padEnd(12, "0");

class Cancelled extends Error {}

const SPECIALISTS: Specialist[] = [
  { name: "general_assistant", title: "Lead", group: "lead", description: "Reads every request first, answers simple ones and plans the rest.", capabilities: ["planning", "routing", "review"], source: "builtin", core: true },
  { name: "analyst", title: "Analyst", group: "analysis", description: "Profiles datasets, runs statistics and finds what moved.", capabilities: ["profiling", "statistics", "charts"], source: "builtin", core: true },
  { name: "data_engineer", title: "Data engineer", group: "analysis", description: "Loads, cleans and reshapes data so others can use it.", capabilities: ["cleaning", "joins", "validation"], source: "builtin", core: true },
  { name: "ml_engineer", title: "ML engineer", group: "analysis", description: "Trains and evaluates models and explains their drivers.", capabilities: ["modelling", "evaluation"], source: "builtin" },
  { name: "coder", title: "Coder", group: "engineering", description: "Writes and runs code, and fixes what fails.", capabilities: ["python", "debugging"], source: "builtin", core: true },
  { name: "reviewer", title: "Reviewer", group: "engineering", description: "Checks work against the request before it is handed back.", capabilities: ["review", "tests"], source: "builtin" },
  { name: "researcher", title: "Researcher", group: "knowledge", description: "Reads documents and gathers the facts a task needs.", capabilities: ["search", "summaries"], source: "builtin" },
  { name: "writer", title: "Writer", group: "knowledge", description: "Turns findings into a clear report.", capabilities: ["reports", "editing"], source: "builtin", core: true },
];

const SETTINGS: Settings = {
  model: "sample-model",
  endpoint: "sample data, no model is called",
  max_iterations: 30,
  effort: "medium",
  effort_levels: ["low", "medium", "high"],
  yolo: false,
  pattern: "auto",
  patterns: ["auto", "direct", "single", "sequential", "parallel", "conditional", "conversation"],
  memory: true,
  memory_note: "namespace sample",
  verbose: false,
};

interface StepSpec {
  id: string;
  specialist: string;
  objective: string;
  deliverable: string;
  checklist: string[];
  tools: string[];
  summary: string;
  /** ask for approval before this tool call index */
  approve?: { at: number; tool: string; code: string; risk: "low" | "medium" | "high" };
  /** fail on this attempt number (1 = first try), then succeed or not */
  failOn?: number[];
  error?: string;
}

interface LiveRun {
  summary: RunSummary;
  plan: PlanDoc;
  events: TeamEvent[];
  msg: AssistantMessage;
  conv: Conversation;
  cancelled: string | null;
  cancelledAgents: Set<string>;
  paused: boolean;
  notes: string[];
  waiting: Map<string, (body: AnswerBody) => void>;
  files: { path: string; size: number; mtime: number }[];
  answers: { kind: string; tool?: string; answer: string; via: string }[];
}

function step(spec: StepSpec, index: number): PlanStep {
  return {
    id: spec.id,
    index,
    specialist: spec.specialist,
    objective: spec.objective,
    deliverable: spec.deliverable,
    status: "pending",
    attempts: 0,
    started: null,
    finished: null,
    duration_s: null,
    checklist: null,
    activity: null,
    tool_calls: 0,
    handoff: null,
    follow_up: null,
    summary: null,
    error: null,
    retry_reason: null,
  };
}

const ANSWER_SEQ = `## What moved in Q2

Revenue fell **8.4%** quarter on quarter. Almost all of the drop comes from one region and one price band.

| Region | Q1 revenue | Q2 revenue | Change |
| --- | ---: | ---: | ---: |
| North | 1,240,000 | 1,265,000 | +2.0% |
| Europe | 980,000 | 941,000 | -4.0% |
| Asia-Pacific | 760,000 | 524,000 | -31.1% |

### Why

1. **Asia-Pacific lost its mid-tier customers.** Orders between 400 and 600 USD fell by 47% after the April threshold change.
2. **Discount usage doubled** in the same band, so the orders that stayed were worth less.
3. North and Europe are within normal quarter-to-quarter variation.

### What to change

- Move the pricing threshold back from 500 to 450 USD for Asia-Pacific and measure for four weeks.
- Cap stacked discounts at 15% in the mid tier.

\`\`\`python
q2 = sales[sales.quarter == "Q2"]
by_region = q2.groupby("region").revenue.sum().sort_values()
\`\`\`

The figures are in \`reports/q2_revenue.md\`; the cleaned data is in \`data/sales_clean.parquet\`.`;

const ANSWER_PAR = `## Three options, compared

| Option | Monthly cost | Setup time | Fits the need |
| --- | ---: | ---: | --- |
| Managed warehouse | 4,200 USD | 2 weeks | yes |
| Self-hosted | 1,900 USD | 7 weeks | yes, with one more hire |
| Spreadsheet plus scripts | 300 USD | 3 days | only for this quarter |

**Recommendation:** the managed warehouse. It is the only option that meets the reporting deadline without adding headcount, and its cost is covered by retiring two existing tools.

The three specialists agreed on the ranking; they disagreed on the self-hosted setup time (5 to 9 weeks), so the table shows the middle estimate.`;

const ANSWER_CONV = `## Decision: ship the smaller model

The three specialists argued it through in three rounds and converged.

- **Analyst:** the larger model is 1.8 points more accurate, inside the noise of a 2,000-row test set.
- **ML engineer:** the smaller model is four times cheaper to serve and retrains in minutes.
- **Reviewer:** neither model is safe for accounts younger than 30 days; both need a fallback rule there.

**Outcome:** ship the smaller model with a rule-based fallback for new accounts, and re-run the comparison when the test set reaches 10,000 rows.`;

interface Script {
  routing: RunSummary["routing"];
  run(r: LiveRun, d: DemoServer, text: string): Promise<string>;
}

export class DemoServer {
  private settings: Settings = { ...SETTINGS };
  private conversations: Conversation[] = [];
  private runs = new Map<string, LiveRun>();
  private listeners = new Set<(f: Frame) => void>();
  private speed = 1;

  constructor() {
    try {
      const s = Number(window.localStorage.getItem("swarn:demo:speed"));
      if (s > 0) this.speed = s;
    } catch {
      /* default speed */
    }
    this.seed();
  }

  // -------------------------------------------------------------- plumbing

  emit(f: Frame) {
    for (const l of this.listeners) l(f);
  }
  subscribe(l: (f: Frame) => void): () => void {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  }

  private current(): LiveRun | null {
    for (const r of this.runs.values()) if (r.summary.is_running) return r;
    return null;
  }

  private pushRun(r: LiveRun) {
    const s = r.summary;
    const stage = r.plan.stages[r.plan.stages.length - 1];
    const done = r.plan.progress?.done ?? 0;
    const total = r.plan.progress?.total ?? 0;
    const elapsed = now() - (s.started ?? now());
    s.n_events = r.events.length;
    s.estimate = {
      elapsed_s: elapsed,
      steps_total: total || null,
      steps_done: done,
      estimated_remaining_s: total && done && done < total ? (elapsed / done) * (total - done) : null,
      usage: s.usage ?? undefined,
      cost: null,
    };
    s.running_agents = stage ? stage.steps.filter((x) => x.status === "running").map((x) => x.specialist ?? x.id) : s.is_running ? ["general_assistant"] : [];
    if (!s.is_running) s.running_agents = [];
    s.pending = [...r.waiting.keys()].map((id) => this.cards.get(id)).filter((c): c is Card => !!c);
    this.emit({ kind: "run", run: structuredClone(s) });
  }

  private pushPlan(r: LiveRun) {
    const p = r.plan;
    p.version += 1;
    p.updated = now();
    const steps = p.stages.flatMap((s) => s.steps);
    const done = steps.filter((s) => s.status === "completed").length;
    p.progress = {
      done,
      total: steps.length,
      percent: steps.length ? Math.round((done / steps.length) * 100) : 0,
      running: steps.filter((s) => s.status === "running").map((s) => s.id),
    };
    this.emit({ kind: "plan", run_id: r.summary.id, plan: structuredClone(p) });
    this.pushRun(r);
  }

  private event(r: LiveRun, type: string, agent: string | null, data: Record<string, unknown>, text: string) {
    const e: TeamEvent = { id: uid(), type, agent, parent: agent && agent !== "general_assistant" ? "team" : null, ts: now(), data };
    r.events.push(e);
    r.summary.usage = { input_tokens: (r.summary.usage?.input_tokens ?? 0) + 900, output_tokens: (r.summary.usage?.output_tokens ?? 0) + 140, calls: (r.summary.usage?.calls ?? 0) + (type === "tool.call" ? 1 : 0) };
    this.emit({ kind: "event", run_id: r.summary.id, status: r.summary.status, text, event: e });
  }

  /** Sleep that honours pause and cancel, in sample-speed time. */
  private async wait(r: LiveRun, ms: number, agent?: string) {
    const end = Date.now() + ms / this.speed;
    for (;;) {
      if (r.cancelled) throw new Cancelled(r.cancelled);
      if (agent && r.cancelledAgents.has(agent)) throw new Cancelled(`agent:${agent}`);
      if (r.paused) {
        if (!r.summary.paused_at) {
          r.summary.paused_at = now();
          r.summary.status = "paused";
          this.event(r, "agent.paused", agent ?? "general_assistant", {}, `${agent ?? "The lead"} is paused`);
          this.pushRun(r);
        }
      } else if (Date.now() >= end) return;
      await new Promise((res) => setTimeout(res, 120));
    }
  }

  private cards = new Map<string, Card>();

  /** Park the run on a card until the person answers it. */
  private async ask(r: LiveRun, card: Card, waitingStep?: PlanStep): Promise<AnswerBody> {
    this.cards.set(card.id, card);
    const prev = r.summary.status;
    r.summary.status = card.kind === "approval" ? "awaiting_approval" : card.kind === "escalation" ? "awaiting_escalation" : "awaiting_input";
    const prevPlan = r.plan.state;
    r.plan.state = "awaiting";
    if (waitingStep) waitingStep.status = "awaiting";
    const answered = new Promise<AnswerBody>((res) => r.waiting.set(card.id, res));
    this.event(r, card.kind === "approval" ? "hitl.approval.requested" : "hitl.input.requested", card.agent ?? "general_assistant", { tool: card.tool, risk: card.risk, question: card.question }, card.kind === "approval" ? `${card.agent} needs your approval to run ${card.tool}` : `${card.agent ?? "The lead"} has a question for you`);
    this.emit({ kind: "request", run_id: r.summary.id, request: structuredClone(card) });
    this.pushPlan(r);
    const cancelWatch = setInterval(() => {
      if (r.cancelled) r.waiting.get(card.id)?.({ request_id: card.id, approved: false, note: "__cancelled__" });
    }, 150);
    const body = await answered;
    clearInterval(cancelWatch);
    r.waiting.delete(card.id);
    this.cards.delete(card.id);
    const via = body.note === "__cancelled__" ? "cancelled" : "browser";
    this.emit({ kind: "request.resolved", run_id: r.summary.id, request: { ...card, via } });
    if (r.cancelled) throw new Cancelled(r.cancelled);
    r.summary.status = prev;
    r.plan.state = prevPlan;
    if (waitingStep) waitingStep.status = "running";
    r.answers.push({ kind: card.kind, tool: card.tool ?? undefined, answer: body.approved === undefined ? String(body.answer ?? "") : body.approved ? "approved" : "declined", via });
    this.event(r, card.kind === "approval" ? "hitl.approval.resolved" : "hitl.input.received", card.agent ?? "general_assistant", { tool: card.tool, approved: body.approved, answer: body.answer }, card.kind === "approval" ? `${card.tool} ${body.approved ? "approved" : "declined"}` : "answer received");
    this.pushPlan(r);
    return body;
  }

  // --------------------------------------------------------------- scripts

  private async lead(r: LiveRun, ms = 1500) {
    r.plan.state = "lead";
    this.pushPlan(r);
    const task = [...r.conv.messages].reverse().find((m): m is UserMessage => m.role === "user")?.text ?? "";
    this.event(r, "agent.started", "general_assistant", { task }, "The lead started reading the request");
    await this.wait(r, ms / 2);
    this.event(
      r,
      "agent.thinking",
      "general_assistant",
      {
        text: `The request is: "${task.slice(0, 160)}". First I should decide whether I can answer this alone or whether it needs specialists.\n\nIf it only needs a short explanation, I answer directly. If it touches data, code or a document, I should split it into steps, give each step to the specialist whose skills fit, and decide whether the steps depend on each other (one after another) or can run side by side.\n\nI also need to check whether anything is ambiguous enough that asking a question now is cheaper than redoing work later, and whether any step runs code or writes a file, because those wait for approval.`,
      },
      "The lead is reasoning about the request",
    );
    await this.wait(r, ms / 2);
  }

  private addStage(r: LiveRun, pattern: string, intent: string, specs: StepSpec[], extra: Partial<PlanStage> = {}): PlanStage {
    const stage: PlanStage = {
      index: r.plan.stages.length + 1,
      pattern,
      source: "lead",
      intent,
      requirements: [],
      answers: [],
      text: `Plan (${pattern}): ` + specs.map((s, i) => `${i + 1}. ${s.specialist}: ${s.objective}`).join(" "),
      switched_from: [],
      steps: specs.map((s, i) => step(s, i + 1)),
      ...extra,
    };
    r.plan.stages.push(stage);
    r.plan.has_plan = true;
    r.plan.state = "running";
    r.plan.current_stage = stage.index;
    r.summary.routing = { pattern, specialists: specs.map((s) => s.specialist), reason: intent, source: "lead", confidence: 0.86 };
    this.event(r, "orchestration.plan", "general_assistant", { pattern }, `The lead planned ${specs.length} step${specs.length === 1 ? "" : "s"} (${pattern})`);
    this.pushPlan(r);
    return stage;
  }

  /** Work one step: checklist, tool calls, an optional approval, an optional failure. Returns false when it failed for good. */
  private async work(r: LiveRun, stage: PlanStage, spec: StepSpec): Promise<boolean> {
    const st = stage.steps.find((s) => s.id === spec.id)!;
    const who = spec.specialist;
    for (;;) {
      st.attempts = (st.attempts ?? 0) + 1;
      st.status = "running";
      st.started = st.started ?? now();
      st.error = null;
      st.checklist = { completed: 0, total: spec.checklist.length, items: spec.checklist.map((title, i) => ({ title, status: i === 0 ? "active" : "pending" })) };
      this.event(r, "orchestration.step.started", who, { step: st.index, assignee: who, goal: spec.objective, index: st.index }, `Step ${st.index}: ${spec.objective} → ${who}`);
      this.pushPlan(r);
      this.event(
        r,
        "agent.thinking",
        who,
        {
          text: `My step is to ${spec.objective.charAt(0).toLowerCase()}${spec.objective.slice(1).replace(/\.$/, "")}. I will work through it in order: ${spec.checklist.join("; ")}.\n\nI start with ${spec.tools[0]} and look at what comes back before deciding the next call. If a result looks wrong I will check the input once rather than repeat the same call, and I will say plainly in my hand-off what I verified and what I only assumed.`,
        },
        `${who} is reasoning about the step`,
      );
      try {
        for (let i = 0; i < spec.checklist.length; i++) {
          const tool = spec.tools[i % spec.tools.length];
          if (r.notes.length) {
            const note = r.notes.shift()!;
            this.event(r, "control.note", who, { note }, `Your note was delivered to ${who}: ${note}`);
          }
          if (spec.approve && spec.approve.at === i && !this.settings.yolo) {
            const card: Card = { id: uid(), kind: "approval", question: `approve ${spec.approve.tool}\n${spec.approve.code}`, options: ["yes", "no"], default: "no", tool: spec.approve.tool, input: { code: spec.approve.code }, risk: spec.approve.risk, agent: who, created: now() };
            const body = await this.ask(r, card, st);
            if (body.approve_all) this.settings.yolo = true;
            if (!body.approved) {
              this.event(r, "tool.blocked", who, { tool: spec.approve.tool, reason: body.note || "declined" }, `${spec.approve.tool} was not run: ${body.note || "declined"}`);
              this.event(r, "policy.correction", who, { tool: spec.approve.tool, error_kind: "declined", attempt: 1, max: 3 }, `${who} is correcting course after a declined step`);
            }
          }
          st.activity = { tool, ts: now() };
          this.event(r, "tool.call", who, { tool, input: { step: spec.checklist[i] } }, `${who} uses ${tool}`);
          this.pushPlan(r);
          await this.wait(r, 1100 + Math.random() * 700, who);
          const failNow = spec.failOn?.includes(st.attempts ?? 1) && i === Math.min(1, spec.checklist.length - 1);
          this.event(r, "tool.result", who, { tool, result: failNow ? `Traceback (most recent call last):\n  File "step.py", line 14, in <module>\n${spec.error ?? "RuntimeError: failed"}` : `ok\n${spec.checklist[i]}: done`, is_error: !!failNow, duration_ms: 800 + Math.round(Math.random() * 900), lines: 2 }, `${tool} ${failNow ? "failed" : "finished"}`);
          st.tool_calls = (st.tool_calls ?? 0) + 1;
          if (failNow) throw new Error(spec.error ?? "The step failed.");
          st.checklist.items[i].status = "done";
          st.checklist.completed = i + 1;
          if (st.checklist.items[i + 1]) st.checklist.items[i + 1].status = "active";
          this.pushPlan(r);
        }
      } catch (e) {
        if (e instanceof Cancelled) {
          st.status = "cancelled";
          st.activity = null;
          st.finished = now();
          st.duration_s = st.finished - (st.started ?? st.finished);
          this.event(r, "agent.cancelled", who, { reason: "cancelled by you" }, `${who} was cancelled`);
          this.pushPlan(r);
          if (e.message.startsWith("agent:")) {
            r.cancelledAgents.delete(who);
            return false;
          }
          throw e;
        }
        const message = e instanceof Error ? e.message : String(e);
        st.activity = null;
        if (spec.failOn?.includes((st.attempts ?? 1) + 1) || (st.attempts ?? 1) >= 2) {
          st.status = "failed";
          st.error = message;
          st.finished = now();
          st.duration_s = st.finished - (st.started ?? st.finished);
          this.event(r, "agent.failed", who, { outcome: "failed", reason: message }, `${who} stopped (failed): ${message}`);
          this.pushPlan(r);
          return false;
        }
        st.retry_reason = message;
        this.event(r, "orchestration.step.retry", who, { index: st.index, attempt: (st.attempts ?? 1) + 1 }, `Retrying step ${st.index} (attempt ${(st.attempts ?? 1) + 1})`);
        this.pushPlan(r);
        await this.wait(r, 900, who);
        continue;
      }
      st.status = "completed";
      st.activity = null;
      st.finished = now();
      st.duration_s = st.finished - (st.started ?? st.finished);
      st.summary = spec.summary;
      st.handoff = `handoffs/${who}-${r.summary.id.slice(0, 6)}.md`;
      r.files.push({ path: st.handoff, size: 2_400 + Math.round(Math.random() * 4000), mtime: now() });
      this.event(r, "agent.completed", who, { outcome: "complete", summary: spec.summary }, `${who} finished: ${spec.summary}`);
      this.pushPlan(r);
      return true;
    }
  }

  private async review(r: LiveRun, ms = 1400) {
    r.plan.state = "reviewing";
    this.pushPlan(r);
    await this.wait(r, ms);
    r.plan.state = "running";
  }

  private scripts(): Record<string, Script> {
    // the scripts below are plain objects, so they reach the server through this alias
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const d = this;
    return {
      direct: {
        routing: { pattern: "lead", specialists: ["general_assistant"], reason: "A short question the lead can answer itself.", source: "lead" },
        async run(r) {
          await d.lead(r, 1800);
          const text = "I am the lead of a team of specialists: an analyst, a data engineer, an ML engineer, a coder, a reviewer, a researcher and a writer.\n\nGive me a task and I will either answer it myself, ask you what I need to know, or write a plan and hand the steps to the right specialists. Anything that runs code or writes a file waits for your approval first.";
          d.event(r, "agent.text", "general_assistant", { text }, "The lead answered");
          return text;
        },
      },

      sequential: {
        routing: { pattern: "lead", specialists: ["general_assistant"], reason: "Reading the request.", source: "lead" },
        async run(r) {
          await d.lead(r);
          const form: Card = {
            id: uid(), kind: "questions", agent: "general_assistant", created: now(), question: "",
            form: {
              title: "2 questions for you",
              note: "Pick an option or type your own answer. A question left blank takes its suggested option.",
              timeout_s: 300,
              questions: [
                { id: "q1", index: 1, header: "Period", question: "Which period should the analysis cover?", type: "single", risk: "low", allow_text: true, recommended: "Q2 against Q1", options: [{ label: "Q2 against Q1", description: "Quarter on quarter", recommended: true }, { label: "Q2 against last year's Q2", description: "Year on year" }] },
                { id: "q2", index: 2, header: "Output", question: "What should I hand back?", type: "multi", risk: "low", allow_text: true, options: [{ label: "A written summary", description: "Findings and a recommendation", recommended: true }, { label: "The cleaned dataset", description: "As a parquet file" }, { label: "Charts", description: "One per finding" }] },
              ],
            },
          };
          const body = await d.ask(r, form);
          let picked: Record<string, { selected?: string[]; text?: string }> = {};
          try {
            picked = (JSON.parse(body.answer ?? "{}") as { answers?: typeof picked }).answers ?? {};
          } catch {
            /* suggested answers */
          }
          const a1 = picked.q1?.text || picked.q1?.selected?.[0] || "Q2 against Q1";
          const a2 = picked.q2?.text || picked.q2?.selected?.join(", ") || "A written summary";
          const specs: StepSpec[] = [
            { id: "data_engineer", specialist: "data_engineer", objective: "Load sales.csv, fix types and remove duplicate orders.", deliverable: "A clean dataset and a note on what was dropped.", checklist: ["Load the file", "Check types and missing values", "Remove duplicates", "Save the clean dataset"], tools: ["read_file", "run_python"], summary: "Loaded 48,210 rows; dropped 312 duplicates and 41 rows with no region." },
            { id: "analyst", specialist: "analyst", objective: "Find what moved between the two periods, by region and price band.", deliverable: "Figures per region and the three largest changes.", checklist: ["Summarise by region", "Summarise by price band", "Test the largest changes", "Write the findings"], tools: ["run_python", "plot_column"], summary: "Asia-Pacific fell 31%; the drop sits in the 400 to 600 USD band.", approve: { at: 2, tool: "run_python", risk: "high", code: "import pandas as pd\n\nsales = pd.read_parquet('data/sales_clean.parquet')\nq = sales.groupby(['quarter', 'region', 'band']).revenue.sum().unstack('quarter')\nq['change'] = (q['Q2'] - q['Q1']) / q['Q1']\nq.sort_values('change').to_csv('reports/q2_changes.csv')\nprint(q.sort_values('change').head(10))" } },
            { id: "writer", specialist: "writer", objective: "Write the summary with the recommendation.", deliverable: "A short report in Markdown.", checklist: ["Outline", "Draft", "Check every figure against the data"], tools: ["write_file"], summary: "Report written to reports/q2_revenue.md." },
          ];
          const stage = d.addStage(r, "sequential", "Explain the Q2 revenue change and say what to do about it.", specs, {
            requirements: ["Compare " + a1, "Hand back: " + a2],
            answers: [{ header: "Period", question: "Which period should the analysis cover?", answer: a1 }, { header: "Output", question: "What should I hand back?", answer: a2 }],
          });
          for (let i = 0; i < specs.length; i++) {
            if (i > 0) d.event(r, "orchestration.handoff", specs[i - 1].specialist, { from: specs[i - 1].specialist, to: specs[i].specialist }, `${specs[i - 1].specialist} handed off to ${specs[i].specialist}`);
            const ok = await d.work(r, stage, specs[i]);
            if (!ok) throw new Error("A step was cancelled, so the plan could not finish.");
          }
          r.files.push({ path: "reports/q2_revenue.md", size: 6_120, mtime: now() }, { path: "data/sales_clean.parquet", size: 1_840_000, mtime: now() });
          return ANSWER_SEQ;
        },
      },

      parallel: {
        routing: { pattern: "lead", specialists: ["general_assistant"], reason: "Reading the request.", source: "lead" },
        async run(r) {
          await d.lead(r);
          const specs: StepSpec[] = [
            { id: "researcher", specialist: "researcher", objective: "Cost and limits of a managed warehouse.", deliverable: "A one-page brief.", checklist: ["Collect pricing", "List the limits", "Write the brief"], tools: ["search", "read_file"], summary: "About 4,200 USD a month; two weeks to set up." },
            { id: "data_engineer", specialist: "data_engineer", objective: "What a self-hosted setup needs.", deliverable: "A list of components and effort.", checklist: ["Size the cluster", "Estimate the effort", "Write the brief"], tools: ["run_python", "read_file"], summary: "About 1,900 USD a month and seven weeks of work." },
            { id: "analyst", specialist: "analyst", objective: "How far spreadsheets and scripts can go.", deliverable: "The point where they stop being enough.", checklist: ["Measure the current volume", "Project one year", "Write the brief"], tools: ["run_python"], summary: "Enough for this quarter; breaks near 2 million rows." },
          ];
          const stage = d.addStage(r, "parallel", "Compare three ways to run the reporting pipeline.", specs, { requirements: ["Same criteria for all three", "Monthly cost in USD"] });
          await Promise.all(specs.map((s, i) => d.wait(r, i * 350).then(() => d.work(r, stage, s))));
          await d.review(r);
          const round2: StepSpec[] = [{ id: "writer", specialist: "writer", objective: "Merge the three briefs into one comparison and recommend one.", deliverable: "A comparison table and a recommendation.", checklist: ["Line up the criteria", "Build the table", "Write the recommendation"], tools: ["write_file"], summary: "Recommended the managed warehouse." }];
          const s2 = d.addStage(r, "single", "Turn the three briefs into one recommendation.", round2);
          await d.work(r, s2, round2[0]);
          return ANSWER_PAR;
        },
      },

      conversation: {
        routing: { pattern: "lead", specialists: ["general_assistant"], reason: "Reading the request.", source: "lead" },
        async run(r) {
          await d.lead(r);
          const specs: StepSpec[] = [
            { id: "analyst", specialist: "analyst", objective: "Argue from the accuracy figures.", deliverable: "A position, revised each round.", checklist: ["State the position"], tools: ["run_python"], summary: "The accuracy gap is inside the noise." },
            { id: "ml_engineer", specialist: "ml_engineer", objective: "Argue from serving cost and retraining time.", deliverable: "A position, revised each round.", checklist: ["State the position"], tools: ["run_python"], summary: "The smaller model is four times cheaper to serve." },
            { id: "reviewer", specialist: "reviewer", objective: "Challenge both and name the risks.", deliverable: "The open risks.", checklist: ["Challenge the positions"], tools: ["read_file"], summary: "Both need a fallback for new accounts." },
          ];
          const stage = d.addStage(r, "conversation", "Decide which churn model to ship.", specs);
          for (let round = 1; round <= 2; round++) {
            for (const s of specs) {
              const st = stage.steps.find((x) => x.id === s.id)!;
              st.status = "running";
              st.started = st.started ?? now();
              st.attempts = 1;
              st.activity = { tool: s.tools[0], ts: now() };
              st.checklist = { completed: round - 1, total: 2, items: [{ title: "Round 1: state the position", status: round > 1 ? "done" : "active" }, { title: "Round 2: respond to the others", status: round > 1 ? "active" : "pending" }] };
              d.event(r, "agent.text", s.specialist, { text: `${s.summary} (round ${round})` }, `${s.specialist}: ${s.summary}`);
              d.pushPlan(r);
              await d.wait(r, 1700, s.specialist);
              st.checklist.completed = round;
              st.checklist.items[round - 1].status = "done";
              st.tool_calls = (st.tool_calls ?? 0) + 1;
              st.activity = null;
              st.status = round === 2 ? "completed" : "pending";
              if (round === 2) {
                st.finished = now();
                st.duration_s = st.finished - (st.started ?? st.finished);
                st.summary = s.summary;
              }
              d.pushPlan(r);
            }
          }
          return ANSWER_CONV;
        },
      },

      failing: {
        routing: { pattern: "lead", specialists: ["general_assistant"], reason: "Reading the request.", source: "lead" },
        async run(r) {
          await d.lead(r);
          const specs: StepSpec[] = [
            { id: "data_engineer", specialist: "data_engineer", objective: "Load the customer table and build the training set.", deliverable: "A training set with a churn label.", checklist: ["Load the table", "Build the label", "Save the training set"], tools: ["read_file", "run_python"], summary: "Training set of 18,400 customers saved." },
            { id: "ml_engineer", specialist: "ml_engineer", objective: "Train a churn model and report its accuracy.", deliverable: "A model file and its test metrics.", checklist: ["Split the data", "Train the model", "Evaluate on the test set"], tools: ["run_python"], summary: "", failOn: [1, 2], error: "ValueError: the column 'signup_date' contains 2,314 values that are not dates, so the features could not be built." },
            { id: "writer", specialist: "writer", objective: "Explain the model's main drivers.", deliverable: "A one-page explanation.", checklist: ["List the drivers", "Write the page"], tools: ["write_file"], summary: "" },
          ];
          const stage = d.addStage(r, "sequential", "Build a churn model and explain it.", specs);
          await d.work(r, stage, specs[0]);
          const ok = await d.work(r, stage, specs[1]);
          if (!ok) {
            stage.steps[2].status = "blocked";
            d.pushPlan(r);
            throw new Error(specs[1].error);
          }
          return "";
        },
      },
    };
  }

  private pickScript(text: string): Script {
    const t = text.toLowerCase();
    const s = this.scripts();
    if (/\b(debate|discuss|argue|conversation)\b/.test(t)) return s.conversation;
    if (/\b(parallel|compare|options|side by side)\b/.test(t)) return s.parallel;
    if (/\b(fail|error|broken)\b|best churn model/.test(t)) return s.failing;
    if (t.length < 40 && !/\b(analy[sz]e|report|revenue|data|csv|profile)\b/.test(t)) return s.direct;
    return s.sequential;
  }

  private start(conv: Conversation, text: string): LiveRun {
    const id = uid();
    const script = this.pickScript(text);
    const msg: AssistantMessage = { id: uid(), role: "assistant", run_id: id, ts: now(), started: now(), status: "running", outcome: null, summary: null, error: null, why: null, usage: { input_tokens: 0, output_tokens: 0, calls: 0 }, elapsed_s: null, routing: script.routing, plan: null, pending: null, artifacts: {} };
    conv.messages.push(msg);
    conv.updated = now();
    conv.turns = (conv.turns ?? 0) + 1;
    conv.last_status = "running";
    const r: LiveRun = {
      summary: { id, conversation_id: conv.id, message_id: msg.id, status: "running", is_running: true, outcome: null, summary: null, error: null, n_events: 0, started: now(), finished: null, paused_at: null, estimate: null, usage: { input_tokens: 0, output_tokens: 0, calls: 0 }, routing: script.routing, running_agents: ["general_assistant"], pending: [], catch_ups: [] },
      plan: { run_id: id, version: 0, updated: now(), state: "idle", has_plan: false, current_stage: null, progress: { done: 0, total: 0, percent: 0, running: [] }, stages: [] },
      events: [], msg, conv, cancelled: null, cancelledAgents: new Set(), paused: false, notes: [], waiting: new Map(), files: [], answers: [],
    };
    this.runs.set(id, r);
    void this.drive(r, script, text);
    return r;
  }

  private async drive(r: LiveRun, script: Script, text: string) {
    const s = r.summary;
    await new Promise((res) => setTimeout(res, 50));
    try {
      const answer = await script.run(r, this, text);
      s.status = "complete";
      s.outcome = "complete";
      s.summary = answer;
      r.plan.state = "complete";
    } catch (e) {
      if (e instanceof Cancelled) {
        s.status = "cancelled";
        s.outcome = "cancelled";
        s.error = "The run was cancelled.";
        r.plan.state = "cancelled";
        for (const st of r.plan.stages.flatMap((x) => x.steps)) if (st.status === "pending" || st.status === "running" || st.status === "awaiting") st.status = "cancelled";
        r.msg.why = { outcome: "cancelled", text: "You cancelled the run. The steps that had finished are kept.", chain: [] };
      } else {
        const message = e instanceof Error ? e.message : String(e);
        const failed = r.plan.stages.flatMap((x) => x.steps).find((x) => x.status === "failed");
        s.status = "failed";
        s.outcome = "failed";
        s.error = message;
        r.plan.state = "failed";
        r.msg.why = { outcome: "failed", text: failed ? `Step ${failed.index} (${failed.specialist}) failed twice with the same error, so the steps after it could not start.` : message, chain: failed ? [{ kind: "tool.result", agent: failed.specialist ?? "", detail: message }, { kind: "orchestration.step.retry", agent: failed.specialist ?? "", detail: "attempt 2 failed the same way" }] : [] };
      }
    }
    s.is_running = false;
    s.finished = now();
    s.paused_at = null;
    Object.assign(r.msg, { status: s.status, outcome: s.outcome, summary: s.summary, error: s.error, usage: s.usage, elapsed_s: s.finished - (s.started ?? s.finished), routing: s.routing, plan: structuredClone(r.plan) });
    r.conv.last_status = s.status;
    r.conv.updated = now();
    this.pushPlan(r);
    r.msg.plan = structuredClone(r.plan);
  }

  // ------------------------------------------------------------------ seed

  private seed() {
    const t = now();
    const mk = (id: string, pattern: string, specs: [string, string, string, string, string | null][], state: string): PlanDoc => ({
      run_id: id, version: 30, updated: t - 86_000, state, has_plan: true, current_stage: 1,
      progress: { done: specs.filter((s) => s[3] === "completed").length, total: specs.length, percent: Math.round((specs.filter((s) => s[3] === "completed").length / specs.length) * 100), running: [] },
      stages: [{ index: 1, pattern, source: "lead", intent: "Profile the invoices and reconcile the totals.", requirements: ["Totals per supplier", "Flag anything that does not add up"], answers: [], text: "", switched_from: [],
        steps: specs.map(([sp, objective, deliverable, status, error], i) => ({ id: sp, index: i + 1, specialist: sp, objective, deliverable, status, attempts: status === "failed" ? 2 : 1, started: t - 86_400 + i * 40, finished: t - 86_360 + i * 40, duration_s: 31 + i * 9, checklist: status === "blocked" ? null : { completed: status === "completed" ? 3 : 1, total: 3, items: [{ title: "Read the inputs", status: "done" }, { title: "Do the work", status: status === "completed" ? "done" : "active" }, { title: "Write the hand-off", status: status === "completed" ? "done" : "pending" }] }, activity: null, tool_calls: status === "blocked" ? 0 : 5 + i, handoff: status === "completed" ? `handoffs/${sp}-seed.md` : null, follow_up: null, summary: status === "completed" ? "Done as planned." : null, error, retry_reason: status === "failed" ? error : null })) }],
    });
    const c1: Conversation = {
      id: "sample-invoices", title: "Reconcile the March invoices", created: t - 86_500, updated: t - 86_300, turns: 1, last_status: "complete",
      messages: [
        { id: uid(), role: "user", text: "Extract the totals from the attached invoices and reconcile them against the ledger.", ts: t - 86_500, attachments: [{ name: "invoices_march.zip", size: 412_000 }] } satisfies UserMessage,
        { id: uid(), role: "assistant", run_id: "seedrun00001", ts: t - 86_500, started: t - 86_500, status: "complete", outcome: "complete", error: null, why: null, usage: { input_tokens: 61_200, output_tokens: 7_900, calls: 23 }, elapsed_s: 128, routing: { pattern: "sequential", specialists: ["researcher", "analyst", "writer"], reason: "Extract, reconcile, then report.", source: "lead" },
          summary: "## Reconciliation\n\n41 of 43 invoices match the ledger.\n\n| Supplier | Invoices | Invoice total | Ledger total | Difference |\n| --- | ---: | ---: | ---: | ---: |\n| Northwind | 18 | 84,210.00 | 84,210.00 | 0.00 |\n| Contoso | 14 | 61,930.50 | 61,480.50 | 450.00 |\n| Fabrikam | 11 | 27,115.20 | 27,115.20 | 0.00 |\n\n**Two invoices need attention:** Contoso 2291 and 2304 are in the batch but missing from the ledger (450.00 together).",
          plan: mk("seedrun00001", "sequential", [["researcher", "Read every invoice and extract supplier, number and total.", "A table of 43 invoices.", "completed", null], ["analyst", "Match the invoices against the ledger.", "Matches and differences per supplier.", "completed", null], ["writer", "Write the reconciliation summary.", "A short report.", "completed", null]], "complete") } satisfies AssistantMessage,
      ],
    };
    const c2: Conversation = {
      id: "sample-forecast", title: "Forecast next quarter's demand", created: t - 2 * 86_400, updated: t - 2 * 86_400 + 90, turns: 1, last_status: "failed",
      messages: [
        { id: uid(), role: "user", text: "Forecast next quarter's demand per product from orders.csv.", ts: t - 2 * 86_400, attachments: [{ name: "orders.csv", size: 2_300_000 }] } satisfies UserMessage,
        { id: uid(), role: "assistant", run_id: "seedrun00002", ts: t - 2 * 86_400, started: t - 2 * 86_400, status: "failed", outcome: "failed", summary: null, error: "KeyError: 'order_date' is not a column of orders.csv.", why: { outcome: "failed", text: "Step 2 (ml_engineer) failed twice with the same error, so the report step could not start.", chain: [{ kind: "tool.result", agent: "ml_engineer", detail: "KeyError: 'order_date'" }] }, usage: { input_tokens: 22_400, output_tokens: 2_100, calls: 9 }, elapsed_s: 74, routing: { pattern: "sequential", specialists: ["data_engineer", "ml_engineer", "writer"], reason: "Prepare, model, then report.", source: "lead" },
          plan: mk("seedrun00002", "sequential", [["data_engineer", "Load orders.csv and aggregate by week.", "A weekly series per product.", "completed", null], ["ml_engineer", "Fit a forecast per product.", "Forecasts with intervals.", "failed", "KeyError: 'order_date' is not a column of orders.csv. The file has 'ordered_at' instead."], ["writer", "Write up the forecast.", "A short report.", "blocked", null]], "failed") } satisfies AssistantMessage,
      ],
    };
    this.conversations = [c1, c2];
  }

  // ------------------------------------------------------------------ REST

  private summaryOf(c: Conversation) {
    return { id: c.id, title: c.title, created: c.created, updated: c.updated, turns: c.turns, last_status: c.last_status };
  }
  private conv(id: string): Conversation {
    const c = this.conversations.find((x) => x.id === id);
    if (!c) throw new TeamApiError(404, "That conversation does not exist.");
    return c;
  }
  private run(id: string): LiveRun {
    const r = this.runs.get(id);
    if (!r) throw new TeamApiError(404, "That run is no longer in memory.");
    return r;
  }
  private convView(c: Conversation): Conversation {
    const runs: Record<string, RunSummary> = {};
    for (const r of this.runs.values()) if (r.summary.conversation_id === c.id) runs[r.summary.id] = structuredClone(r.summary);
    return structuredClone({ ...c, runs });
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    await new Promise((res) => setTimeout(res, 140));
    const url = new URL(path, "http://sample.local");
    const p = url.pathname.split("/").filter(Boolean).slice(1); // drop "api"
    const b = (body ?? {}) as Record<string, unknown>;
    const out = (v: unknown) => structuredClone(v) as T;

    if (p[0] === "meta") return out({ version: "sample", settings: this.settings, specialists: SPECIALISTS, workspace: "/workspace", current_run: this.current()?.summary ?? null } satisfies Meta);
    if (p[0] === "settings") {
      if (method === "PUT") Object.assign(this.settings, b);
      return out(this.settings);
    }
    if (p[0] === "conversations") {
      if (!p[1]) {
        if (method === "POST") {
          const c: Conversation = { id: uid(), title: "New conversation", created: now(), updated: now(), turns: 0, last_status: null, messages: [] };
          this.conversations.unshift(c);
          return out(this.convView(c));
        }
        return out({ conversations: [...this.conversations].sort((a, c) => (c.updated ?? 0) - (a.updated ?? 0)).map((c) => this.summaryOf(c)), current_run: this.current()?.summary ?? null });
      }
      const c = this.conv(p[1]);
      if (p[2] === "messages") {
        if (this.current()) throw new TeamApiError(409, "The team is still working on the previous message.");
        const text = String(b.text ?? "").trim();
        if (!text) throw new TeamApiError(422, "A message needs some text.");
        c.messages.push({ id: uid(), role: "user", text, ts: now(), attachments: (b.attachments as UserMessage["attachments"]) ?? [], data_dir: (b.data_dir as string) ?? null });
        if (!c.turns) c.title = text.length > 60 ? text.slice(0, 57) + "…" : text;
        const r = this.start(c, text);
        return out({ conversation: this.convView(c), run: r.summary });
      }
      if (method === "PATCH") {
        c.title = String(b.title ?? c.title);
        return out(this.summaryOf(c));
      }
      if (method === "DELETE") {
        if (this.current()?.summary.conversation_id === c.id) throw new TeamApiError(409, "This conversation's run is still working. Cancel it first.");
        this.conversations = this.conversations.filter((x) => x !== c);
        return out({ deleted: c.id });
      }
      return out(this.convView(c));
    }
    if (p[0] === "runs") {
      const r = this.run(p[1]);
      const s = r.summary;
      if (!p[2]) {
        const since = Number(url.searchParams.get("since") ?? 0) || 0;
        return out({ ...s, events: r.events.slice(since), plan_state: r.plan, plan: r.plan.stages.map((x) => x.text).join("\n"), story: this.story(r) });
      }
      if (p[2] === "plan") return out(r.plan);
      if (p[2] === "report") return out({ run: s, result: { outcome: s.outcome ?? s.status, error: s.error, usage: s.usage }, attribution: r.msg.why ?? { outcome: s.outcome ?? "running", text: "" }, confidence: { text: s.outcome === "complete" ? "High: every figure in the answer was read from a tool result in this run.\nSources: the attached files and the hand-offs listed below." : "" }, story: this.story(r), estimate: s.estimate, files: r.files, answers: r.answers });
      if (p[2] === "files") return out({ files: r.files });
      if (p[2] === "trace") return out({ trace: r.events.map((e) => `${new Date((e.ts ?? 0) * 1000).toISOString().slice(11, 19)}  ${(e.agent ?? "run").padEnd(18)} ${e.type}`).join("\n"), conflicts: [] });
      if (p[2] === "graph") return out({ mermaid: "flowchart LR\n  lead[general_assistant] --> " + (s.routing?.specialists ?? []).join(" --> ") });
      if (p[2] === "answer") {
        const a = b as unknown as AnswerBody;
        const res = r.waiting.get(a.request_id);
        if (!res) throw new TeamApiError(409, "Nothing is waiting for that answer any more.");
        res(a);
        return out(s);
      }
      if (p[2] === "agents") {
        if (!s.is_running) throw new TeamApiError(409, "The run is no longer running.");
        r.cancelledAgents.add(decodeURIComponent(p[3] ?? ""));
        return out(s);
      }
      if (!s.is_running) throw new TeamApiError(409, "The run is no longer running.");
      if (p[2] === "pause") r.paused = true;
      if (p[2] === "resume") {
        r.paused = false;
        s.paused_at = null;
        s.status = "running";
        this.event(r, "agent.resumed", "general_assistant", {}, "The run resumed");
        this.pushRun(r);
        return out({ ...s, catch_up: `While paused, nothing changed. ${r.plan.progress?.done ?? 0} of ${r.plan.progress?.total ?? 0} steps are done; the team carries on from there.` });
      }
      if (p[2] === "inject") r.notes.push(String(b.note ?? ""));
      if (p[2] === "switch") {
        const stage = r.plan.stages[r.plan.stages.length - 1];
        if (!stage) throw new TeamApiError(409, "There is no plan to reshape yet.");
        stage.switched_from = [...(stage.switched_from ?? []), stage.pattern];
        this.event(r, "orchestration.pattern_switched", "general_assistant", { from: stage.pattern, to: b.pattern }, `Coordination switched from ${stage.pattern} to ${String(b.pattern)}`);
        stage.pattern = String(b.pattern);
        this.pushPlan(r);
      }
      if (p[2] === "cancel") r.cancelled = String(b.reason ?? "cancelled");
      return out(s);
    }
    if (p[0] === "history") {
      if (p[1]) return out({ text: `session ${p[1]}\n\n[sample data: a real backend returns the specialist's full log here]\n\n00:00  started\n00:04  tool.call   read_file\n00:05  tool.result ok\n00:31  completed` });
      return out({ sessions: this.conversations.flatMap((c) => c.messages.filter((m): m is AssistantMessage => m.role === "assistant").map((m) => ({ id: m.run_id + "0000", task: c.title, outcome: m.outcome, duration_s: m.elapsed_s, started_at: m.started }))) });
    }
    if (p[0] === "changes") return out({ text: "Files written by the team\n\n  reports/q2_revenue.md        6.1 KB   new\n  data/sales_clean.parquet     1.8 MB   new\n\nValidation\n\n  reports/q2_revenue.md        every figure matches the data\n\n[sample data]" });
    throw new TeamApiError(404, `${method} ${path} is not part of the sample backend.`);
  }

  private story(r: LiveRun): string {
    const steps = r.plan.stages.flatMap((s) => s.steps);
    if (!steps.length) return "The lead answered this message itself; no team was convened.";
    return steps.map((s) => `- **${s.specialist}** ${s.status === "completed" ? "finished" : `is ${s.status}`}: ${s.summary ?? s.objective ?? ""}`).join("\n");
  }
}

function sampleFile(path: string): string {
  return `# ${path.split("/").pop()}\n\n*Sample data: with a real backend this is the file the specialist wrote.*\n\n## Result\n\nThe step finished as planned.\n\n| Check | Result |\n| --- | --- |\n| Inputs read | yes |\n| Output written | yes |\n\n## For the next specialist\n\nNothing is left open.\n`;
}

export function demoTransport(): Transport {
  const server = new DemoServer();
  return {
    demo: true,
    request: (method, path, body) => server.request(method, path, body),
    async upload(files: File[], batch?: string | null): Promise<UploadResult> {
      const dir = batch ?? String(Math.floor(now()));
      return { data_dir: `/workspace/uploads/${dir}`, relative_dir: `uploads/${dir}`, files: files.map((f) => ({ name: f.name, size: f.size, path: `uploads/${dir}/${f.name}` })) };
    },
    fileUrl(path: string): string {
      return `data:text/markdown;charset=utf-8,${encodeURIComponent(sampleFile(path))}`;
    },
    async fileText(path: string): Promise<string> {
      await new Promise((res) => setTimeout(res, 200));
      return sampleFile(path);
    },
    connect(onFrame: (f: Frame) => void, onStatus: (s: ConnStatus) => void) {
      onStatus("live");
      onFrame({ kind: "hello", version: "sample", current_run: null });
      return server.subscribe(onFrame);
    },
  };
}
