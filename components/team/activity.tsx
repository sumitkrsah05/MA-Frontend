"use client";

/**
 * The activity log (docs/inte.md §9): what happened, step by step, from the
 * `event` frames. Rows are grouped by agent; a tool call is paired with the
 * next result from the same agent; long output is folded. Model calls, usage
 * and other bookkeeping events are hidden unless the verbose setting is on.
 *
 * Long logs draw their latest rows only, with a control to bring back earlier
 * ones, so a run with thousands of events stays quick.
 */

import { memo, useEffect, useMemo, useRef, useState } from "react";
import { AlertIcon, ArrowRightIcon, Button, CheckIcon, ChevronDownIcon, ChevronRightIcon, FOCUS, InfoIcon, TerminalIcon, ThoughtIcon } from "@/components/ui";
import type { EventRow, TeamEvent } from "@/lib/team/types";
import { Avatar, Fold, Md, StatusMark, agentColor, dur, formatClock, titleOf, useSpecialists } from "./bits";

export const QUIET = new Set(["model.call.started", "model.call.finished", "step.started", "usage", "task.updated", "context.compacted", "orchestration.work.progress", "orchestration.plan"]);
const WINDOW = 300;

export const str = (v: unknown, max = 400): string => {
  const s = typeof v === "string" ? v : v == null ? "" : JSON.stringify(v);
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
};

/** A sentence for an event that arrived over REST without the server's narration. */
export function narrate(e: TeamEvent, who: string): string {
  const d = e.data ?? {};
  switch (e.type) {
    case "agent.started":
      return `started on: ${str(d.task, 140)}`;
    case "agent.completed":
      return `finished: ${str(d.summary, 200)}`;
    case "agent.failed":
      return `stopped (${str(d.outcome) || "failed"}): ${str(d.reason, 200)}`;
    case "agent.cancelled":
      return `was cancelled${d.reason ? `: ${str(d.reason)}` : ""}`;
    case "agent.awaiting":
      return "is waiting for you";
    case "agent.paused":
      return "is paused";
    case "agent.resumed":
      return `resumed${d.catch_up ? `: ${str(d.catch_up)}` : ""}`;
    case "policy.correction":
      return `self-correcting (${str(d.attempt) || "1"} of ${str(d.max) || "3"})${d.error_kind ? `: ${str(d.error_kind)}` : ""}`;
    case "policy.guardrail":
      return `Suspicious content was flagged in a ${str(d.tool) || "tool"} result`;
    case "policy.doom_loop":
      return str(d.text) || "was repeating itself and has been told to change approach";
    case "policy.budget":
      return str(d.text);
    case "hitl.approval.requested":
      return `needs your approval to run ${str(d.tool) || "a tool"}`;
    case "hitl.approval.resolved":
      return `${str(d.tool) || "The request"} was ${d.approved ? "approved" : "declined"}`;
    case "hitl.input.requested":
      return `asked you: ${str(d.question, 160)}`;
    case "hitl.input.received":
      return "received your answer";
    case "orchestration.handoff":
      return `${str(d.from)} handed off to ${str(d.to)}`;
    case "orchestration.step.retry":
      return `Retrying step ${str(d.index) || "?"} (attempt ${str(d.attempt) || "?"})`;
    case "orchestration.pattern_switched":
      return `Coordination switched from ${str(d.from)} to ${str(d.to)}`;
    case "orchestration.conflict":
      return `Agents disagreed: ${str(d.summary, 200)}`;
    case "control.note":
      return `Your note was delivered: ${str(d.note, 200)}`;
    case "progress":
      return str(d.text);
    default:
      return `${who}: ${e.type}`;
  }
}

export type Tone = "plain" | "muted" | "warn" | "err" | "ok";

export function toneOf(type: string): Tone {
  if (type === "agent.failed" || type === "tool.blocked") return "err";
  if (type === "agent.completed") return "ok";
  if (type.startsWith("policy.") || type === "orchestration.conflict" || type === "orchestration.step.retry" || type.startsWith("hitl.") || type === "agent.awaiting") return "warn";
  if (type === "progress" || type === "agent.started" || type === "agent.cancelled" || type === "agent.paused" || type === "agent.resumed") return "muted";
  return "plain";
}

const TONE_TEXT: Record<Tone, string> = { plain: "text-fg", muted: "text-muted", warn: "text-warn", err: "text-err", ok: "text-fg" };

// -------------------------------------------------------------- the model

export interface Item {
  key: string;
  kind: "line" | "tool" | "text" | "thinking" | "divider";
  row: EventRow;
  /** the result paired with a tool call */
  result?: TeamEvent;
}

interface Group {
  key: string;
  agent: string | null;
  items: Item[];
}

export const same = (a: unknown, b: string | null | undefined) => !!b && typeof a === "string" && a.trim() === b.trim();

function build(rows: EventRow[], verbose: boolean, omit?: string | null): Group[] {
  const groups: Group[] = [];
  /** the open tool call of each agent, waiting for its result */
  const open = new Map<string, Item>();
  rows.forEach((row, i) => {
    const e = row.event;
    if (QUIET.has(e.type) && !verbose) return;
    // the answer is drawn once, under the steps: not again as a step
    if (e.type === "agent.text" && same(e.data?.text, omit)) return;
    const agent = e.agent ?? null;
    const key = e.id ?? `${i}`;
    if (e.type === "tool.result") {
      const call = open.get(agent ?? "");
      if (call && !call.result) {
        call.result = e;
        open.delete(agent ?? "");
        return;
      }
    }
    const item: Item = {
      key,
      row,
      kind: e.type === "tool.call" || e.type === "tool.result" ? "tool" : e.type === "agent.text" ? "text" : e.type === "agent.thinking" ? "thinking" : e.type === "orchestration.step.started" ? "divider" : "line",
    };
    if (e.type === "tool.call") open.set(agent ?? "", item);
    const last = groups[groups.length - 1];
    if (item.kind === "divider" || !last || last.agent !== agent || last.items[0]?.kind === "divider") groups.push({ key, agent, items: [item] });
    else last.items.push(item);
  });
  return groups;
}

// ------------------------------------------------------------------- rows

/** The one argument worth reading at a glance: a path, a command, a query. */
function hint(input: unknown): string {
  if (!input || typeof input !== "object") return "";
  for (const k of ["path", "file", "filename", "command", "cmd", "query", "url", "name", "step"]) {
    const v = (input as Record<string, unknown>)[k];
    if (typeof v === "string" && v.trim()) return v.trim().split("\n")[0];
  }
  const first = Object.values(input as Record<string, unknown>).find((v) => typeof v === "string" && v.trim());
  return typeof first === "string" ? first.trim().split("\n")[0] : "";
}

export function ToolRow({ item, chat }: { item: Item; chat: boolean }) {
  const [open, setOpen] = useState(false);
  const e = item.row.event;
  const d = e.data ?? {};
  const isCall = e.type === "tool.call";
  const res = isCall ? item.result?.data : d;
  const tool = str(d.tool) || "tool";
  const failed = !!res?.is_error;
  const running = isCall && !item.result;
  const input = isCall && d.input && Object.keys(d.input as object).length ? JSON.stringify(d.input, null, 2) : "";
  const output = res?.result != null ? (typeof res.result === "string" ? res.result : JSON.stringify(res.result, null, 2)) : "";
  const ms = typeof res?.duration_ms === "number" ? res.duration_ms : null;
  const has = !!(input || output);
  const glance = isCall ? hint(d.input) : "";
  return (
    <div>
      <button
        type="button"
        disabled={!has}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={has ? open : undefined}
        title={has ? (open ? "Hide the input and result" : "Show the input and result") : undefined}
        className={`group flex w-full items-center gap-1.5 rounded-chip px-1 text-left transition-colors enabled:hover:bg-hover ${chat ? "py-1 text-13" : "py-0.5 text-12"} ${FOCUS}`}
      >
        <span className="w-3 shrink-0 text-faint">{has ? open ? <ChevronDownIcon size={11} /> : <ChevronRightIcon size={11} /> : null}</span>
        <TerminalIcon size={12} className="shrink-0 text-faint" />
        <span className={`shrink-0 ${failed ? "text-err" : "text-muted"}`}>{running ? "Running" : failed ? "Failed" : isCall ? "Used" : "Result of"}</span>
        <code className="shrink-0 font-mono text-11 text-fg">{tool}</code>
        {glance && <span className="min-w-0 truncate text-11 text-faint">{glance}</span>}
        <span className="ml-auto flex shrink-0 items-center gap-1.5 text-10 text-faint">
          {ms != null && <span className="font-mono tabular-nums">{ms < 1000 ? `${Math.round(ms)} ms` : dur(ms / 1000)}</span>}
          {running ? <StatusMark status="running" size={12} /> : failed ? <span className="inline-flex items-center gap-1 text-err"><StatusMark status="failed" size={12} />failed</span> : <StatusMark status="completed" size={12} />}
        </span>
      </button>
      {open && has && (
        <div className="mb-1.5 ml-[18px] mt-1 space-y-1.5 animate-fade-in-fast motion-reduce:animate-none">
          {input && (
            <div>
              <div className="mb-0.5 text-10 uppercase tracking-wide text-faint">input</div>
              <Fold text={input} />
            </div>
          )}
          {output && (
            <div>
              <div className="mb-0.5 text-10 uppercase tracking-wide text-faint">result</div>
              <Fold text={output} tone={failed ? "err" : "default"} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The agent's reasoning, readable in place. Past a few lines it is squeezed
 * and fades out; the arrow under it opens the whole thought.
 */
function Thinking({ text, chat, label = "Thinking" }: { text: string; chat: boolean; label?: string }) {
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = body.current;
    if (!el || open) return;
    const ro = new ResizeObserver(() => setLong(el.scrollHeight > el.clientHeight + 2));
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, text]);
  return (
    <div className="px-1 py-1">
      <div className={`flex items-center gap-1.5 text-muted ${chat ? "text-12" : "text-11"}`}>
        <span className="w-3 shrink-0" />
        <ThoughtIcon size={12} className="shrink-0" />
        <span className="font-medium">{label}</span>
      </div>
      <div className="ml-[18px] mt-1 border-l-2 border-edge pl-2.5">
        <div ref={body} className={`whitespace-pre-wrap break-words text-muted ${chat ? "text-13 leading-[20px]" : "text-12 leading-[18px]"} ${open ? "" : `think-clamp ${long ? "think-fade" : ""}`}`}>
          {text}
        </div>
        {(long || open) && (
          <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className={`mt-1 inline-flex items-center gap-1 rounded-chip border border-edge-soft bg-raised px-1.5 py-0.5 text-11 text-muted transition-colors hover:border-edge hover:text-fg ${FOCUS}`}>
            <ChevronDownIcon size={12} className={`transition-transform duration-150 ${open ? "rotate-180" : ""}`} />
            {open ? "Show less" : `Show full ${label.toLowerCase()}`}
          </button>
        )}
      </div>
    </div>
  );
}

/** What an agent wrote along the way (Markdown), squeezed the same way. */
export function Said({ text, chat, className = "py-1 pl-[22px] pr-1" }: { text: string; chat: boolean; className?: string }) {
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = body.current;
    if (!el || open) return;
    const ro = new ResizeObserver(() => setLong(el.scrollHeight > el.clientHeight + 2));
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, text]);
  return (
    <div className={className}>
      <div ref={body} className={open ? "" : `said-clamp ${long ? "think-fade" : ""}`}>
        <Md className={chat ? "!text-13" : "!text-12"}>{text}</Md>
      </div>
      {(long || open) && (
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className={`mt-1 inline-flex items-center gap-1 rounded-chip border border-edge-soft bg-raised px-1.5 py-0.5 text-11 text-muted transition-colors hover:border-edge hover:text-fg ${FOCUS}`}>
          <ChevronDownIcon size={12} className={`transition-transform duration-150 ${open ? "rotate-180" : ""}`} />
          {open ? "Show less" : "Show all of it"}
        </button>
      )}
    </div>
  );
}

function Line({ item, who, chat, pretty }: { item: Item; who: string; chat: boolean; pretty: (text: string) => string }) {
  const e = item.row.event;
  const tone = toneOf(e.type);
  const text = pretty(item.row.text || narrate(e, who));
  const icon =
    tone === "err" ? <StatusMark status="failed" size={12} /> : tone === "ok" ? <CheckIcon size={12} className="text-ok" /> : tone === "warn" ? <AlertIcon size={12} className="text-warn" /> : e.type === "orchestration.handoff" ? <ArrowRightIcon size={12} className="text-faint" /> : <InfoIcon size={12} className="text-faint" />;
  return (
    <div className={`flex items-start gap-1.5 px-1 ${chat ? "py-1 text-13 leading-[19px]" : "py-0.5 text-12 leading-[18px]"} ${TONE_TEXT[tone]}`}>
      <span className="w-3 shrink-0" />
      <span className="mt-[3px] shrink-0">{icon}</span>
      <span className="min-w-0 break-words">{text}</span>
    </div>
  );
}

const GroupBlock = memo(function GroupBlock({ group, titles, chat, pretty }: { group: Group; titles: (name: string | null) => string; chat: boolean; pretty: (text: string) => string }) {
  const first = group.items[0];
  const who = titles(group.agent);
  if (first.kind === "divider") {
    const d = first.row.event.data ?? {};
    const assignee = str(d.assignee) || group.agent || "";
    const goal = str(d.goal, 160);
    return (
      <div className="flex items-center gap-2 pb-1 pt-3 first:pt-0" role="separator">
        <span className={`shrink-0 rounded-chip border border-edge bg-raised px-1.5 py-0.5 font-semibold ${chat ? "text-12" : "text-11"} ${agentColor(assignee)}`}>
          Step {str(d.index ?? d.step) || "·"} · {titles(assignee)}
        </span>
        {goal && <span className={`min-w-0 truncate text-fg ${chat ? "text-13" : "text-12"}`} title={goal}>{goal}</span>}
        <span className="h-px min-w-4 flex-1 bg-edge" aria-hidden />
        <span className="font-mono text-10 tabular-nums text-faint">{formatClock(first.row.event.ts)}</span>
      </div>
    );
  }
  return (
    <div className="py-1">
      <div className="mb-0.5 flex items-center gap-1.5">
        {group.agent ? <Avatar name={group.agent} title={who} size={16} /> : <span className="h-4 w-4 rounded-full border border-edge bg-raised" aria-hidden />}
        <span className={`font-semibold ${chat ? "text-12" : "text-11"} ${agentColor(group.agent)}`}>{group.agent ? who : "Run"}</span>
        <span className="font-mono text-10 tabular-nums text-faint">{formatClock(first.row.event.ts)}</span>
      </div>
      <div className="ml-[7px] border-l border-edge-soft pl-2">
        {group.items.map((item) =>
          item.kind === "tool" ? (
            <ToolRow key={item.key} item={item} chat={chat} />
          ) : item.kind === "thinking" ? (
            <Thinking key={item.key} text={str(item.row.event.data?.text, 20_000).trim()} chat={chat} />
          ) : item.kind === "text" ? (
            <Said key={item.key} text={str(item.row.event.data?.text, 20_000).trim()} chat={chat} />
          ) : (
            <Line key={item.key} item={item} who={who} chat={chat} pretty={pretty} />
          ),
        )}
      </div>
    </div>
  );
});

/** Totals for the steps header: "12 steps · 9 tool calls". `omit` is the answer, which is not a step. */
export function logCounts(rows: EventRow[] | undefined, omit?: string | null): { steps: number; tools: number; thoughts: number } {
  let steps = 0;
  let tools = 0;
  let thoughts = 0;
  for (const r of rows ?? []) {
    const e = r.event;
    if (QUIET.has(e.type)) continue;
    if (e.type === "agent.text" && same(e.data?.text, omit)) continue;
    if (e.type === "tool.call") tools += 1;
    if (e.type === "agent.thinking") thoughts += 1;
    if (e.type !== "tool.result") steps += 1;
  }
  return { steps, tools, thoughts };
}

/** One short sentence for what is happening right now: the newest step in words. */
export function latestLine(rows: EventRow[] | undefined, titles: (name: string | null) => string): string {
  for (let i = (rows?.length ?? 0) - 1; i >= 0; i--) {
    const { event: e, text } = rows![i];
    if (QUIET.has(e.type)) continue;
    const who = titles(e.agent ?? null);
    if (e.type === "agent.thinking") return `${who} is thinking`;
    if (e.type === "tool.call") return `${who} is running ${str(e.data?.tool) || "a tool"}`;
    if (e.type === "tool.result") return `${who} got the result of ${str(e.data?.tool) || "a tool"}`;
    if (e.type === "agent.text") return `${who} is writing`;
    return str((text || narrate(e, who)).split(e.agent || "\u0000").join(who), 120);
  }
  return "";
}

/**
 * `chat`: drawn inside a turn, a size up and showing the latest `window` rows.
 * `omit`: the run's answer, so the lead's closing text is not listed twice.
 */
export function ActivityLog({ rows, verbose = false, live = false, empty, chat = false, omit, window: size = WINDOW }: { rows: EventRow[] | undefined; verbose?: boolean; live?: boolean; empty?: string; chat?: boolean; omit?: string | null; window?: number }) {
  const specialists = useSpecialists();
  const [extra, setExtra] = useState(0);
  const groups = useMemo(() => build(rows ?? [], verbose, omit), [rows, verbose, omit]);
  const titles = useMemo(() => (name: string | null) => titleOf(specialists, name), [specialists]);
  // the server's sentences name agents by id ("data_engineer finished"): say their titles instead
  const pretty = useMemo(() => {
    const names = [...new Set([...Object.keys(specialists), "general_assistant"])].filter((n) => /^[\w-]+$/.test(n));
    const re = new RegExp(`\\b(${names.join("|")})\\b`, "g");
    return (text: string) => text.replace(re, (n) => titleOf(specialists, n));
  }, [specialists]);
  // draw the latest groups; earlier ones come back on request
  let count = 0;
  let from = groups.length;
  while (from > 0 && count < size + extra) {
    from -= 1;
    count += groups[from].items.length;
  }
  const hidden = groups.slice(0, from).reduce((n, g) => n + g.items.length, 0);

  if (!groups.length) return <p className="py-2 text-12 text-muted">{empty ?? (live ? "Nothing has happened yet." : "No activity was recorded for this run.")}</p>;
  return (
    <div aria-live={live ? "polite" : undefined} aria-relevant="additions" role="log" aria-label="Activity log">
      {hidden > 0 && (
        <div className="mb-2 flex items-center gap-2">
          <Button size="sm" variant="ghost" onClick={() => setExtra((n) => n + Math.max(size, 40))}>
            Show {Math.min(hidden, Math.max(size, 40))} earlier
          </Button>
          <span className="text-11 text-faint">{hidden} earlier {hidden === 1 ? "step is" : "steps are"} folded away</span>
        </div>
      )}
      {groups.slice(from).map((g) => (
        <GroupBlock key={g.key} group={g} titles={titles} chat={chat} pretty={pretty} />
      ))}
    </div>
  );
}
