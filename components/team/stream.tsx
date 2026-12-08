"use client";

/**
 * The work of a run, as it reads in the chat: a quiet stream. Thinking shows
 * while it happens, then squeezes to a "Thought process" line; tool calls
 * fold to "Used 3 tools"; the plan is a compact checklist. Each line opens on
 * its arrow. The detailed plan and the complete log are in the inspector.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertIcon, BoltIcon, CheckIcon, ChevronDownIcon, ChevronRightIcon, FOCUS, InfoIcon, ListIcon, ThoughtIcon } from "@/components/ui";
import type { EventRow, PlanDoc } from "@/lib/team/types";
import { QUIET, Said, ToolRow, logCounts, narrate, same, str, toneOf, type Item } from "./activity";
import { Avatar, StatusMark, agentColor, dur, statusKey, titleOf, useSpecialists } from "./bits";
import { LeadLine } from "./plan";

/** Covered elsewhere in the turn (cards, answer records, the plan), or bookkeeping. */
const HIDDEN = new Set(["agent.started", "agent.awaiting", "orchestration.handoff", "hitl.approval.requested", "hitl.approval.resolved", "hitl.input.requested", "hitl.input.received"]);
const LIVE_WINDOW = 10;

type Entry = { key: string; agent: string | null } & (
  | { kind: "who"; step?: string; goal?: string }
  | { kind: "thought"; text: string }
  | { kind: "tools"; items: Item[] }
  | { kind: "text"; text: string }
  | { kind: "line"; row: EventRow }
);

/** Entries in order, and where the plan card goes: at the point the lead wrote the plan. */
function build(rows: EventRow[], omit: string | null | undefined): { entries: Entry[]; cut: number | null } {
  const out: Entry[] = [];
  const open = new Map<string, Item>();
  let cut: number | null = null;
  let agent: string | null | undefined;
  rows.forEach((row, i) => {
    const e = row.event;
    const d = e.data ?? {};
    if (cut === null && (e.type === "orchestration.plan" || e.type === "orchestration.step.started")) cut = out.length;
    if (e.type === "orchestration.step.started") {
      const who = str(d.assignee) || e.agent || null;
      out.push({ kind: "who", key: e.id ?? `${i}`, agent: who, step: str(d.index ?? d.step), goal: str(d.goal, 200) });
      agent = who;
      return;
    }
    if (QUIET.has(e.type) || HIDDEN.has(e.type)) return;
    if (e.type === "agent.text" && same(d.text, omit)) return;
    const a = e.agent ?? null;
    const key = e.id ?? `${i}`;
    if (e.type === "tool.result") {
      const call = open.get(a ?? "");
      if (call && !call.result) {
        call.result = e;
        open.delete(a ?? "");
        return;
      }
    }
    // name the agent when it changes; a turn the lead works alone needs no label
    if (a && a !== agent) {
      if (agent !== undefined || a !== "general_assistant") out.push({ kind: "who", key: `w${key}`, agent: a });
      agent = a;
    }
    if (e.type === "tool.call" || e.type === "tool.result") {
      const item: Item = { key, row, kind: "tool" };
      if (e.type === "tool.call") open.set(a ?? "", item);
      const last = out[out.length - 1];
      if (last?.kind === "tools" && last.agent === a) last.items.push(item);
      else out.push({ kind: "tools", key, agent: a, items: [item] });
    } else if (e.type === "agent.thinking") out.push({ kind: "thought", key, agent: a, text: str(d.text, 20_000).trim() });
    else if (e.type === "agent.text") out.push({ kind: "text", key, agent: a, text: str(d.text, 20_000).trim() });
    else out.push({ kind: "line", key, agent: a, row });
  });
  return { entries: out, cut };
}

// ------------------------------------------------------------- the pieces

/** Opens and closes by animating its height. */
function Reveal({ open, children, flush = false }: { open: boolean; children: ReactNode; flush?: boolean }) {
  // `flush`: a block of the turn. Its gap to the block above is padding inside it, so it folds away too.
  return (
    <div className={`${flush ? "!mt-0 " : ""}grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none ${open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`} inert={!open}>
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

/**
 * Something new in a working run grows into place instead of popping in.
 * `on` is read once, when it mounts: what was already there on load is drawn
 * as is. The wrappers stay after the animation so the content keeps its state.
 */
export function Enter({ on, children }: { on: boolean; children: ReactNode }) {
  const [done, setDone] = useState(!on);
  return (
    <div className={done ? undefined : "stream-in"} onAnimationEnd={(e) => e.target === e.currentTarget && setDone(true)}>
      <div className={done ? undefined : "min-h-0 overflow-hidden"}>{children}</div>
    </div>
  );
}

/** One quiet line with an arrow: "Thought process ›", "Used 3 tools ›". */
function FoldLine({ icon, open, onClick, children, busy = false }: { icon: ReactNode; open: boolean; onClick: () => void; children: ReactNode; busy?: boolean }) {
  return (
    <button type="button" onClick={onClick} aria-expanded={open} className={`group -ml-1 inline-flex max-w-full items-center gap-1.5 rounded-md px-1 py-0.5 text-13 text-muted transition-colors hover:text-fg ${FOCUS}`}>
      <span className="shrink-0">{icon}</span>
      <span className={`min-w-0 truncate ${busy ? "shimmer-text motion-reduce:animate-none motion-reduce:text-muted" : ""}`}>{children}</span>
      <ChevronRightIcon size={13} className={`shrink-0 text-faint transition-transform duration-200 group-hover:text-fg ${open ? "rotate-90" : ""}`} />
    </button>
  );
}

/**
 * Reasoning. While it is the newest thing in a working run it shows, squeezed
 * to a few lines; when the agent moves on it folds to its line. The arrow
 * opens all of it.
 */
function Thought({ text, current }: { text: string; current: boolean }) {
  const [choice, setChoice] = useState<boolean | null>(null);
  const open = choice ?? current;
  const squeezed = choice === null && text.length > 320;
  return (
    <div>
      <FoldLine icon={<ThoughtIcon size={14} />} open={open} onClick={() => setChoice(!open)} busy={current}>
        {current ? "Thinking" : "Thought process"}
      </FoldLine>
      <Reveal open={open}>
        <div className={`ml-[6px] mt-1.5 whitespace-pre-wrap break-words border-l border-edge pl-3.5 text-13 leading-[20px] text-muted ${squeezed ? "think-clamp think-fade" : ""}`}>{text}</div>
      </Reveal>
    </div>
  );
}

function Tools({ items, live }: { items: Item[]; live: boolean }) {
  const [open, setOpen] = useState(false);
  // rows are drawn from the first opening on, and stay for the closing animation
  const [seen, setSeen] = useState(false);
  const pendingItem = live ? items.find((i) => i.row.event.type === "tool.call" && !i.result) : undefined;
  const failed = items.filter((i) => (i.result?.data ?? i.row.event.data)?.is_error).length;
  const name = (i: Item) => str(i.row.event.data?.tool) || "a tool";
  return (
    <div>
      <FoldLine
        icon={<BoltIcon size={14} />}
        open={open}
        busy={!!pendingItem}
        onClick={() => {
          setSeen(true);
          setOpen(!open);
        }}
      >
        {pendingItem ? `Running ${name(pendingItem)}` : items.length === 1 ? `Used ${name(items[0])}` : `Used ${items.length} tools`}
        {failed > 0 && <span className="text-err"> · {failed} failed</span>}
      </FoldLine>
      <Reveal open={open}>
        <div className="ml-[6px] mt-1 border-l border-edge pl-2">{seen && items.map((i) => <ToolRow key={i.key} item={i} chat />)}</div>
      </Reveal>
    </div>
  );
}

function Who({ agent, step, goal, title }: { agent: string | null; step?: string; goal?: string; title: string }) {
  return (
    <div className="flex items-center gap-2 pt-1.5">
      {agent && <Avatar name={agent} title={title} size={18} />}
      <span className={`shrink-0 text-13 font-semibold ${agentColor(agent)}`}>{title}</span>
      {(step || goal) && (
        <span className="min-w-0 truncate text-12 text-muted" title={goal}>
          {step ? `Step ${step}` : ""}
          {step && goal ? " · " : ""}
          {goal}
        </span>
      )}
    </div>
  );
}

function Line({ row, text }: { row: EventRow; text: string }) {
  const tone = toneOf(row.event.type);
  const icon = tone === "err" ? <StatusMark status="failed" size={13} /> : tone === "warn" ? <AlertIcon size={13} className="text-warn" /> : tone === "ok" ? <CheckIcon size={13} className="text-ok" /> : <InfoIcon size={13} className="text-faint" />;
  return (
    <div className={`flex items-start gap-1.5 text-13 leading-[19px] ${tone === "err" ? "text-err" : tone === "warn" ? "text-warn" : "text-muted"}`}>
      <span className="mt-[3px] shrink-0">{icon}</span>
      <span className="min-w-0 break-words">{text}</span>
    </div>
  );
}

// ------------------------------------------------------------ the plan card

/** The plan as a checklist: one line a step. Everything else about it is in the inspector. */
function PlanCard({ plan, settled, onDetails }: { plan: PlanDoc; settled: boolean; onDetails: () => void }) {
  const specialists = useSpecialists();
  const [choice, setChoice] = useState<boolean | null>(null);
  const open = choice ?? !settled;
  const steps = plan.stages.flatMap((s) => s.steps);
  const done = steps.filter((s) => statusKey(s.status) === "completed").length;
  const rounds = plan.stages.length > 1;
  return (
    <section aria-label="Plan" className="max-w-[680px] rounded-composer border border-edge bg-panel shadow-hair">
      <div className="flex items-center gap-1 pl-3.5 pr-1.5">
        <ListIcon size={15} className="shrink-0 text-muted" />
        <span className="ml-1 text-14 font-semibold text-fg">Plan</span>
        <button type="button" onClick={onDetails} title="Open the detailed plan: checklists, hand-offs, timings" className={`ml-1.5 inline-flex items-center gap-0.5 rounded px-1 text-12 text-muted transition-colors hover:text-fg ${FOCUS}`}>
          Details
          <ChevronRightIcon size={11} />
        </button>
        <button type="button" onClick={() => setChoice(!open)} aria-expanded={open} aria-label={open ? "Fold the plan" : "Show the plan's steps"} className={`ml-auto inline-flex items-center gap-1.5 rounded-md px-2 py-2.5 text-13 tabular-nums text-muted transition-colors hover:text-fg ${FOCUS}`}>
          <span aria-live="polite">
            {done} of {steps.length} complete
          </span>
          <ChevronDownIcon size={14} className={`transition-transform duration-200 ${open ? "" : "-rotate-90"}`} />
        </button>
      </div>
      <Reveal open={open}>
        <ol className="space-y-2 px-3.5 pb-3.5 pt-0.5">
          {plan.stages.map((stage) => (
            <li key={stage.index}>
              {rounds && <div className="mb-1.5 mt-1 text-10 font-semibold uppercase tracking-wide text-faint">Round {stage.index}</div>}
              <ol className="space-y-2">
                {stage.steps.map((st) => {
                  const k = statusKey(st.status);
                  const who = titleOf(specialists, st.specialist || st.id);
                  const text = st.objective || who;
                  return (
                    <li key={st.id} className="flex items-center gap-2.5 transition-colors duration-300">
                      <StatusMark status={st.status} size={16} />
                      <span title={text} className={`min-w-0 flex-1 truncate text-13 leading-[19px] transition-colors duration-300 ${k === "running" || k === "awaiting" ? "font-medium text-fg" : k === "failed" ? "text-err" : k === "completed" ? "text-muted" : "text-muted"}`}>
                        {text}
                      </span>
                      {st.objective && <span className={`hidden shrink-0 text-11 sm:inline ${k === "running" || k === "awaiting" ? agentColor(st.specialist || st.id) : "text-faint"}`}>{who}</span>}
                    </li>
                  );
                })}
              </ol>
            </li>
          ))}
        </ol>
      </Reveal>
    </section>
  );
}

// ---------------------------------------------------------------- the work

export function Work({ rows, plan, live, working, reading, summary, elapsed, onPlanDetails }: { rows: EventRow[] | undefined; plan: PlanDoc | null; live: boolean; working: boolean; reading: boolean; summary: string | null | undefined; elapsed: number | null | undefined; onPlanDetails: () => void }) {
  const specialists = useSpecialists();
  const { entries, cut } = useMemo(() => build(rows ?? [], summary), [rows, summary]);
  const [choice, setChoice] = useState<boolean | null>(null);
  const [extra, setExtra] = useState(0);
  // the server's sentences name agents by id ("data_engineer finished"): say their titles instead
  const pretty = useMemo(() => {
    const names = [...new Set([...Object.keys(specialists), "general_assistant"])].filter((n) => /^[\w-]+$/.test(n));
    const re = new RegExp(`\\b(${names.join("|")})\\b`, "g");
    return (text: string) => text.replace(re, (n) => titleOf(specialists, n));
  }, [specialists]);

  const hasPlan = !!plan?.has_plan && plan.stages.length > 0;
  const open = working || (choice ?? false);
  const at = cut ?? (hasPlan ? 0 : entries.length);
  // a working run draws its newest entries; earlier ones come back on request
  const from = working ? Math.max(0, entries.length - LIVE_WINDOW - extra) : 0;
  const last = entries[entries.length - 1];
  const { steps } = logCounts(rows, summary);

  // once the run ends the stream folds; forget the "show earlier" count with it
  const wasWorking = useRef(working);
  useEffect(() => {
    if (wasWorking.current && !working) setExtra(0);
    wasWorking.current = working;
  }, [working]);

  // a turn that was seen working animates what arrives; a finished one loaded later does not
  const [sawWorking] = useState(working);
  const draw = (e: Entry) => (
    <Enter key={e.key} on={live}>
      <div className="pb-2.5">{piece(e)}</div>
    </Enter>
  );
  const piece = (e: Entry) => {
    const title = titleOf(specialists, e.agent);
    switch (e.kind) {
      case "who":
        return <Who agent={e.agent} step={e.step} goal={e.goal} title={title} />;
      case "thought":
        return <Thought text={e.text} current={live && e === last} />;
      case "tools":
        return <Tools items={e.items} live={live} />;
      case "text":
        return <Said text={e.text} chat className="" />;
      default:
        return <Line row={e.row} text={pretty(e.row.text || narrate(e.row.event, title))} />;
    }
  };
  const before = entries.slice(from, Math.max(at, from));
  const after = entries.slice(Math.max(at, from));
  const thinkingNow = live && last?.kind === "thought";

  return (
    <>
      {!working && entries.length > 0 && (
        <Enter on={sawWorking}>
          <FoldLine icon={<BoltIcon size={14} />} open={open} onClick={() => setChoice(!open)}>
            {dur(elapsed) ? `Worked for ${dur(elapsed)}` : "How the team worked"} · {steps} step{steps === 1 ? "" : "s"}
          </FoldLine>
        </Enter>
      )}
      {working && from > 0 && (
        <button type="button" onClick={() => setExtra((n) => n + 30)} className={`-ml-1 rounded-md px-1 py-0.5 text-12 text-accent hover:underline ${FOCUS}`}>
          Show {Math.min(from, 30)} earlier step{Math.min(from, 30) === 1 ? "" : "s"}
        </button>
      )}
      {before.length > 0 && (
        <Reveal open={open} flush>
          <div className={`-mb-2.5 ${!working || from > 0 ? "pt-3" : ""}`}>{before.map(draw)}</div>
        </Reveal>
      )}
      {hasPlan && plan && (
        <Enter on={live}>
          <PlanCard plan={plan} settled={!working && !!summary} onDetails={onPlanDetails} />
        </Enter>
      )}
      {after.length > 0 && (
        <Reveal open={open} flush>
          <div className={`-mb-2.5 ${hasPlan || before.length > 0 || !working || from > 0 ? "pt-3" : ""}`} aria-live={live ? "polite" : undefined}>
            {after.map(draw)}
          </div>
        </Reveal>
      )}
      {reading && !thinkingNow && <LeadLine state={plan?.state ?? "lead"} />}
    </>
  );
}
