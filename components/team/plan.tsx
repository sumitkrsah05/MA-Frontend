"use client";

/**
 * The plan (docs/inte.md §6), drawn from the plan document alone: stages →
 * steps → each specialist's checklist. Step state is never worked out from
 * events here. The same component serves the turn (inline, collapsible) and
 * the inspector's Plan tab (always open).
 *
 * Each pattern has its own shape: `single` one card, `sequential` a vertical
 * timeline whose rail fills as steps complete, `parallel` cards side by side
 * over a merge line, `conversation` a row of participants with the speaker lit.
 */

import { useState, type ReactNode } from "react";
import { Badge, ChevronDownIcon, ChevronRightIcon, DocumentIcon, FOCUS, TerminalIcon } from "@/components/ui";
import type { PlanDoc, PlanStage, PlanStep } from "@/lib/team/types";
import { Avatar, LiveTimer, Progress, StatusMark, dur, statusColor, statusKey, statusWord, titleOf, useSpecialists } from "./bits";
import { useFileReader } from "./file-reader";

const STATE_LINE: Record<string, string> = {
  idle: "Starting…",
  lead: "Reading your request…",
  running: "The team is working the plan",
  reviewing: "Reviewing the results…",
  awaiting: "Waiting for you",
  complete: "Plan complete",
  failed: "The plan stopped",
  cancelled: "The plan was cancelled",
};

function planDuration(plan: PlanDoc): number | null {
  const steps = plan.stages.flatMap((s) => s.steps);
  const starts = steps.map((s) => s.started).filter((x): x is number => typeof x === "number");
  const ends = steps.map((s) => s.finished).filter((x): x is number => typeof x === "number");
  if (!starts.length || !ends.length) return null;
  return Math.max(...ends) - Math.min(...starts);
}

/** "Plan · 3 of 3 steps · 1m 12s" */
export function planSummary(plan: PlanDoc): string {
  // `progress` covers the current round; with several rounds the line counts every round's steps
  const steps = plan.stages.flatMap((s) => s.steps);
  const many = plan.stages.length > 1;
  const done = many ? steps.filter((s) => statusKey(s.status) === "completed").length : (plan.progress?.done ?? 0);
  const total = many ? steps.length : (plan.progress?.total ?? steps.length);
  const d = planDuration(plan);
  return `${done} of ${total} step${total === 1 ? "" : "s"}${d != null ? ` · ${dur(d)}` : ""}`;
}

// ------------------------------------------------------------- checklist

function Checklist({ step }: { step: PlanStep }) {
  const list = step.checklist;
  if (!list || !list.items?.length) return null;
  const failed = statusKey(step.status) === "failed";
  return (
    <div className="mt-2.5">
      <div className="mb-1.5 flex items-center gap-2">
        <Progress percent={list.total ? (list.completed / list.total) * 100 : 0} label={`Checklist: ${list.completed} of ${list.total}`} tone={failed ? "err" : list.completed === list.total ? "ok" : "accent"} className="flex-1" />
        <span className="font-mono text-10 tabular-nums text-faint">
          {list.completed}/{list.total}
        </span>
      </div>
      <ul className="space-y-0.5">
        {list.items.map((item, i) => (
          <li key={i} className={`flex items-start gap-2 text-12 leading-[18px] transition-colors duration-200 ${item.status === "active" ? "font-medium text-fg" : "text-muted"}`}>
            <span className="mt-[3px] flex h-3 w-3 shrink-0 items-center justify-center" aria-hidden>
              {item.status === "done" ? (
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="text-ok">
                  <path d="M2.5 6.3l2.3 2.3 4.7-5" />
                </svg>
              ) : item.status === "active" ? (
                <span className="h-1.5 w-1.5 rounded-full bg-accent" />
              ) : (
                <span className="h-1.5 w-1.5 rounded-full border border-faint/70" />
              )}
            </span>
            <span className={item.status === "done" ? "line-through decoration-edge" : ""}>
              {item.title}
              <span className="sr-only"> ({item.status})</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// -------------------------------------------------------------- step card

const CARD_EDGE: Record<string, string> = {
  running: "border-accent/45 shadow-card",
  reviewing: "border-accent/45",
  awaiting: "border-warn/50",
  paused: "border-warn/50",
  failed: "border-err/45",
  completed: "border-edge",
  pending: "border-edge-soft",
  cancelled: "border-edge-soft",
  blocked: "border-edge-soft",
};

function StepCard({ step, dense, hideMark, className = "" }: { step: PlanStep; dense?: boolean; hideMark?: boolean; className?: string }) {
  const specialists = useSpecialists();
  const read = useFileReader();
  const key = statusKey(step.status);
  const quiet = key === "pending" || key === "cancelled" || key === "blocked";
  const name = step.specialist || step.id;
  const attempts = step.attempts ?? 0;
  return (
    <div
      data-status={key}
      className={`min-w-0 rounded-panel border bg-panel transition-[border-color,box-shadow,opacity] duration-200 ease-out ${CARD_EDGE[key] ?? "border-edge"} ${quiet ? "opacity-75" : ""} ${dense ? "p-2.5" : "p-3"} ${className}`}
    >
      {/* 1. status mark, specialist, index */}
      <div className="flex items-center gap-2">
        {!hideMark && <StatusMark status={step.status} size={16} />}
        <Avatar name={name} title={titleOf(specialists, name)} size={20} />
        <span className={`min-w-0 truncate text-13 font-semibold ${key === "cancelled" ? "text-muted line-through" : "text-fg"}`}>{titleOf(specialists, name)}</span>
        <span className="font-mono text-10 text-faint">#{step.index}</span>
        {attempts > 1 && (
          <Badge tone="warn" title={step.retry_reason ?? "This step was retried."} className="!py-0 !text-10">
            attempt {attempts}
          </Badge>
        )}
        <span className={`ml-auto shrink-0 text-11 ${statusColor(step.status)}`}>
          {key === "running" ? <LiveTimer from={step.started} /> : key === "completed" && step.duration_s != null ? <span className="font-mono tabular-nums">{dur(step.duration_s)}</span> : statusWord(step.status)}
        </span>
      </div>

      {/* 2. objective  3. deliverable */}
      {step.objective && <p className={`mt-2 text-13 leading-[19px] ${quiet ? "text-muted" : "text-fg"}`}>{step.objective}</p>}
      {step.deliverable && (
        <p className="mt-1 text-12 leading-[17px] text-muted">
          <span className="text-faint">Hands back:</span> {step.deliverable}
        </p>
      )}

      {/* 4. what it is doing right now */}
      {key === "running" && (
        <div className="mt-2 flex items-center gap-1.5 rounded-chip bg-accent-tint px-2 py-1 text-11 text-accent" aria-live="polite">
          <TerminalIcon size={12} />
          <span className="truncate font-mono">{step.activity?.tool ?? "thinking"}</span>
        </div>
      )}
      {key === "awaiting" && <div className="mt-2 rounded-chip bg-warn-tint px-2 py-1 text-11 font-medium text-warn">Paused until you answer the card below</div>}
      {key === "blocked" && <div className="mt-2 text-11 text-muted">Cannot start: an earlier step failed.</div>}

      {/* 5. the specialist's own checklist */}
      <Checklist step={step} />

      {/* 8. failure, never truncated to nothing */}
      {step.error && <div className="mt-2.5 whitespace-pre-wrap break-words rounded-chip border border-err/30 bg-err-tint px-2 py-1.5 font-mono text-11 leading-[16px] text-err">{step.error}</div>}

      {/* 6. result */}
      {key === "completed" && (step.summary || step.handoff || step.tool_calls) && (
        <div className="mt-2.5 border-t border-edge-soft pt-2">
          {step.summary && <p className="text-12 leading-[17px] text-muted">{step.summary}</p>}
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-11 text-faint">
            {step.tool_calls ? (
              <span className="tabular-nums">
                {step.tool_calls} tool call{step.tool_calls === 1 ? "" : "s"}
              </span>
            ) : null}
            {step.handoff && (
              <button type="button" onClick={() => read(step.handoff!, `${titleOf(specialists, name)} · hand-off`)} className={`inline-flex items-center gap-1 rounded text-accent hover:underline ${FOCUS}`}>
                <DocumentIcon size={12} />
                Read the hand-off
              </button>
            )}
          </div>
        </div>
      )}
      {step.follow_up && (
        <p className="mt-2 text-12 leading-[17px] text-muted">
          <span className="text-faint">Still to do:</span> {step.follow_up}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- layouts

function Sequential({ steps }: { steps: PlanStep[] }) {
  return (
    <ol className="relative">
      {steps.map((step, i) => {
        const done = statusKey(step.status) === "completed";
        const last = i === steps.length - 1;
        return (
          <li key={step.id} className="relative flex gap-3 pb-3 last:pb-0">
            {/* the rail: the stretch below a completed step fills in */}
            {!last && <span aria-hidden className={`absolute bottom-[-11px] left-[7px] top-[31px] w-0.5 rounded-full transition-colors duration-200 ease-out ${done ? "bg-ok" : "bg-fill"}`} />}
            <div className="flex w-4 shrink-0 justify-center">
              <span className="mt-[13px] h-4">
                <StatusMark status={step.status} size={16} />
              </span>
            </div>
            <div className="min-w-0 flex-1">
              <StepCard step={step} hideMark />
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function Parallel({ steps }: { steps: PlanStep[] }) {
  return (
    <div>
      <div className="mb-2 flex items-center gap-2 text-11 text-muted">
        <span className="h-px flex-1 bg-edge" aria-hidden />
        running in parallel
        <span className="h-px flex-1 bg-edge" aria-hidden />
      </div>
      <ol className="grid gap-2.5" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 210px), 1fr))" }}>
        {steps.map((step) => (
          <li key={step.id} className="min-w-0">
            <StepCard step={step} dense className="h-full" />
          </li>
        ))}
      </ol>
      {/* the merge line: every branch joins before the next round */}
      <div className="mx-auto mt-1 flex w-[calc(100%-48px)] flex-col items-center" aria-hidden>
        <span className="h-3 w-full rounded-b-lg border-x border-b border-edge" />
        <span className="h-2 w-px bg-edge" />
        <span className="h-1.5 w-1.5 rounded-full bg-edge" />
      </div>
    </div>
  );
}

function Conversation({ steps }: { steps: PlanStep[] }) {
  const specialists = useSpecialists();
  return (
    <div>
      <ul className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-3 rounded-panel border border-edge-soft bg-raised/50 px-3 py-2.5" aria-label="Participants">
        {steps.map((step) => {
          const name = step.specialist || step.id;
          const speaking = statusKey(step.status) === "running";
          return (
            <li key={step.id} className="flex items-center gap-2">
              <Avatar name={name} title={titleOf(specialists, name)} size={28} active={speaking} />
              <div className="leading-tight">
                <div className={`text-12 transition-colors duration-200 ${speaking ? "font-semibold text-fg" : "text-muted"}`}>{titleOf(specialists, name)}</div>
                <div className={`flex items-center gap-1 text-10 ${speaking ? "text-accent" : statusColor(step.status)}`}>
                  <StatusMark status={step.status} size={10} />
                  {speaking ? "speaking" : statusWord(step.status)}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      <ol className="space-y-2.5">
        {steps.map((step) => (
          <li key={step.id}>
            <StepCard step={step} dense />
          </li>
        ))}
      </ol>
    </div>
  );
}

// ------------------------------------------------------------------ stage

function Details({ stage }: { stage: PlanStage }) {
  const [open, setOpen] = useState(false);
  const reqs = stage.requirements ?? [];
  const answers = stage.answers ?? [];
  if (!reqs.length && !answers.length) return null;
  return (
    <div className="mt-2">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className={`inline-flex items-center gap-1 rounded text-11 text-muted hover:text-fg ${FOCUS}`}>
        {open ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
        Details
        <span className="text-faint">
          · {reqs.length} requirement{reqs.length === 1 ? "" : "s"}
          {answers.length ? ` · ${answers.length} answer${answers.length === 1 ? "" : "s"} from you` : ""}
        </span>
      </button>
      {open && (
        <div className="mt-2 grid gap-3 rounded-panel border border-edge-soft bg-raised/50 p-3 text-12 animate-fade-in-fast motion-reduce:animate-none sm:grid-cols-2">
          {reqs.length > 0 && (
            <div>
              <div className="mb-1 text-10 font-semibold uppercase tracking-wide text-faint">Requirements</div>
              <ul className="list-disc space-y-0.5 pl-4 text-muted">
                {reqs.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </div>
          )}
          {answers.length > 0 && (
            <div>
              <div className="mb-1 text-10 font-semibold uppercase tracking-wide text-faint">Your answers</div>
              <dl className="space-y-1">
                {answers.map((a, i) => (
                  <div key={i}>
                    <dt className="text-muted">{a.question ?? a.header}</dt>
                    <dd className="font-medium text-fg">{a.answer}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Stage({ stage, rounds, collapsible }: { stage: PlanStage; rounds: boolean; collapsible: boolean }) {
  const finished = stage.steps.length > 0 && stage.steps.every((s) => ["completed", "cancelled"].includes(statusKey(s.status)));
  const [open, setOpen] = useState(!(collapsible && finished));
  const done = stage.steps.filter((s) => statusKey(s.status) === "completed").length;
  let body: ReactNode;
  if (stage.pattern === "parallel") body = <Parallel steps={stage.steps} />;
  else if (stage.pattern === "conversation") body = <Conversation steps={stage.steps} />;
  else if (stage.pattern === "single" || stage.steps.length === 1) body = <StepCard step={stage.steps[0]} />;
  else body = <Sequential steps={stage.steps} />;
  if (!stage.steps.length) body = null;

  return (
    <section aria-label={rounds ? `Round ${stage.index}` : "Plan steps"}>
      <div className="flex flex-wrap items-center gap-2">
        {rounds && (
          <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className={`inline-flex items-center gap-1 rounded text-12 font-semibold text-fg ${FOCUS}`}>
            {open ? <ChevronDownIcon size={13} /> : <ChevronRightIcon size={13} />}
            Round {stage.index}
          </button>
        )}
        <Badge tone="accent" className="!py-0 !text-10">
          {stage.pattern}
        </Badge>
        {(stage.switched_from ?? []).length > 0 && <span className="text-10 text-faint">switched from {(stage.switched_from ?? []).join(", ")}</span>}
        {rounds && (
          <span className="ml-auto font-mono text-10 tabular-nums text-faint">
            {done}/{stage.steps.length}
          </span>
        )}
      </div>
      {stage.intent && <p className="mt-1.5 text-13 leading-[19px] text-fg">{stage.intent}</p>}
      {open && (
        <>
          <Details stage={stage} />
          <div className="mt-3">{body}</div>
        </>
      )}
    </section>
  );
}

// ------------------------------------------------------------------- plan

/**
 * `inline`: inside a turn. It is open while the run works and folds to one
 * line once the answer is shown; the person can reopen it. Without `inline`
 * (the inspector) it is always open.
 */
export function PlanView({ plan, inline = false, answered = false }: { plan: PlanDoc; inline?: boolean; answered?: boolean }) {
  const settled = plan.state === "complete";
  // collapsed by default once complete and answered; the person's own choice wins after that
  const [choice, setChoice] = useState<boolean | null>(null);
  const open = !inline || (choice ?? !(settled && answered));

  // no plan: draw no plan component at all
  if (!plan.has_plan || !plan.stages.length) return null;

  const percent = plan.progress?.percent ?? 0;
  const rounds = plan.stages.length > 1;
  const key = statusKey(plan.state);
  const tone = key === "failed" ? "err" : key === "completed" ? "ok" : key === "awaiting" ? "warn" : "accent";

  const head = (
    <div className="flex items-center gap-2">
      <StatusMark status={plan.state} size={16} />
      <span className="text-13 font-semibold text-fg">Plan</span>
      <span className="text-12 tabular-nums text-muted">· {planSummary(plan)}</span>
      <span className={`ml-auto text-11 ${statusColor(plan.state)}`} aria-live="polite">
        {STATE_LINE[plan.state] ?? plan.state}
      </span>
    </div>
  );

  return (
    <div className={`rounded-composer border border-edge bg-panel shadow-hair ${inline ? "" : "border-0 bg-transparent shadow-none"}`}>
      {inline ? (
        <button type="button" onClick={() => setChoice(!open)} aria-expanded={open} className={`flex w-full items-center gap-2 rounded-composer px-3.5 py-2.5 text-left transition-colors hover:bg-hover ${FOCUS}`}>
          <span className="text-muted">{open ? <ChevronDownIcon size={14} /> : <ChevronRightIcon size={14} />}</span>
          <span className="min-w-0 flex-1">{head}</span>
        </button>
      ) : (
        head
      )}
      {open && (
        <div className={inline ? "border-t border-edge-soft px-3.5 pb-3.5 pt-3" : "pt-3"}>
          <Progress percent={percent} label={`Plan progress: ${plan.progress?.done ?? 0} of ${plan.progress?.total ?? 0} steps`} tone={tone} />
          <div className="mt-3.5 space-y-5">
            {plan.stages.map((stage) => (
              <Stage key={stage.index} stage={stage} rounds={rounds} collapsible={rounds && stage.index !== (plan.current_stage ?? plan.stages.length)} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** The quiet line shown while the lead reads the request, before any plan exists. */
export function LeadLine({ state }: { state: string }) {
  const text = state === "reviewing" ? "Reviewing the results…" : "Reading your request…";
  return (
    <div className="flex items-center gap-2 py-1 text-13" role="status" aria-live="polite">
      <StatusMark status="running" size={15} />
      <span className="shimmer-text motion-reduce:animate-none motion-reduce:text-muted">{text}</span>
    </div>
  );
}
