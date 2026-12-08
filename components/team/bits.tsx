"use client";

/**
 * Small shared pieces of the team UI (docs/inte.md §11): the status
 * vocabulary (one icon, one colour and one word per status, the same in the
 * plan, the log, badges and the sidebar), specialist avatars, Markdown with
 * code colour, folded long output, clocks and the progress bar.
 */

import { useEffect, useMemo, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Highlight, themes } from "prism-react-renderer";
import { CopyButton, FOCUS } from "@/components/ui";
import { formatClock, formatTime, timeAgo } from "@/lib/format";
import { useTheme } from "@/lib/theme";
import { useTeam } from "@/lib/team/store";
import type { Specialist } from "@/lib/team/types";

// ------------------------------------------------------------ status marks

export type StatusKey =
  | "pending"
  | "running"
  | "awaiting"
  | "completed"
  | "failed"
  | "cancelled"
  | "blocked"
  | "paused"
  | "reviewing";

interface StatusDef {
  key: StatusKey;
  word: string;
  /** text colour class; the mark and the word share it */
  color: string;
  /** a 10% tint of the same colour, for chips */
  tint: string;
}

const STATUS: Record<StatusKey, StatusDef> = {
  pending: { key: "pending", word: "pending", color: "text-faint", tint: "border-edge bg-raised" },
  running: { key: "running", word: "working", color: "text-accent", tint: "border-accent/35 bg-accent-tint" },
  reviewing: { key: "reviewing", word: "reviewing", color: "text-accent", tint: "border-accent/35 bg-accent-tint" },
  awaiting: { key: "awaiting", word: "waiting for you", color: "text-warn", tint: "border-warn/40 bg-warn-tint" },
  paused: { key: "paused", word: "paused", color: "text-warn", tint: "border-warn/40 bg-warn-tint" },
  completed: { key: "completed", word: "done", color: "text-ok", tint: "border-ok/35 bg-ok-tint" },
  failed: { key: "failed", word: "failed", color: "text-err", tint: "border-err/40 bg-err-tint" },
  cancelled: { key: "cancelled", word: "cancelled", color: "text-muted", tint: "border-edge bg-raised" },
  blocked: { key: "blocked", word: "blocked", color: "text-muted", tint: "border-edge bg-raised" },
};

/** Map any server status string (step, plan state, run status or outcome) onto the vocabulary. */
export function statusKey(status: string | null | undefined): StatusKey {
  const s = (status ?? "").toLowerCase();
  if (s === "complete" || s === "completed" || s === "done") return "completed";
  if (s === "running" || s === "active" || s === "lead" || s === "working") return "running";
  if (s === "reviewing") return "reviewing";
  if (s.startsWith("awaiting")) return "awaiting";
  if (s === "paused") return "paused";
  if (s === "cancelled") return "cancelled";
  if (s === "blocked") return "blocked";
  if (s === "pending" || s === "idle" || s === "queued" || s === "") return "pending";
  return "failed"; // failed, error, max_iterations, max_corrections, …
}

/** What an ended or stopped run is called, in the server's own terms where they are specific. */
export function statusWord(status: string | null | undefined): string {
  const s = (status ?? "").toLowerCase();
  const special: Record<string, string> = {
    awaiting_approval: "waiting for approval",
    awaiting_input: "waiting for an answer",
    awaiting_escalation: "waiting for a decision",
    max_iterations: "hit the step limit",
    max_corrections: "too many errors",
    no_tool_use: "no tool use",
    error: "error",
  };
  return special[s] ?? STATUS[statusKey(s)].word;
}

export function statusColor(status: string | null | undefined): string {
  return STATUS[statusKey(status)].color;
}

/** The mark: a shape per status, so colour is never the only signal. */
export function StatusMark({ status, size = 16, className = "" }: { status: string | null | undefined; size?: number; className?: string }) {
  const key = statusKey(status);
  const def = STATUS[key];
  const common = { width: size, height: size, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
  let body: ReactNode;
  if (key === "completed") {
    body = (
      <>
        <circle cx="8" cy="8" r="6.4" fill="currentColor" stroke="none" opacity="0.16" />
        <circle cx="8" cy="8" r="6.4" />
        <path d="M5.2 8.2l1.9 1.9 3.7-4" className="mark-draw" />
      </>
    );
  } else if (key === "running" || key === "reviewing") {
    // the one looping animation in the UI: the mark of the thing working now
    body = (
      <>
        <circle cx="8" cy="8" r="6.4" opacity="0.25" />
        <g className="animate-spin motion-reduce:animate-none" style={{ transformOrigin: "8px 8px" }}>
          <path d="M8 1.6a6.4 6.4 0 0 1 6.4 6.4" />
        </g>
        <circle cx="8" cy="8" r="2" fill="currentColor" stroke="none" />
      </>
    );
  } else if (key === "awaiting" || key === "paused") {
    body = (
      <>
        <circle cx="8" cy="8" r="6.4" fill="currentColor" stroke="none" opacity="0.16" />
        <circle cx="8" cy="8" r="6.4" />
        <path d="M6.4 5.6v4.8M9.6 5.6v4.8" />
      </>
    );
  } else if (key === "failed") {
    body = (
      <>
        <circle cx="8" cy="8" r="6.4" fill="currentColor" stroke="none" opacity="0.16" />
        <circle cx="8" cy="8" r="6.4" />
        <path d="M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4" />
      </>
    );
  } else if (key === "cancelled" || key === "blocked") {
    body = (
      <>
        <circle cx="8" cy="8" r="6.4" />
        <path d={key === "blocked" ? "M3.6 12.4l8.8-8.8" : "M5.2 8h5.6"} />
      </>
    );
  } else {
    body = <circle cx="8" cy="8" r="6.4" strokeDasharray="2.4 2.4" />;
  }
  return (
    <svg {...common} className={`shrink-0 ${def.color} ${className}`}>
      {body}
    </svg>
  );
}

/** Mark plus word in a chip. `word` overrides the default wording. */
export function StatusChip({ status, word, className = "" }: { status: string | null | undefined; word?: string; className?: string }) {
  const def = STATUS[statusKey(status)];
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border py-0.5 pl-1 pr-2 text-11 font-medium transition-colors duration-200 ${def.tint} ${def.color} ${className}`}>
      <StatusMark status={status} size={13} />
      {word ?? statusWord(status)}
    </span>
  );
}

// ---------------------------------------------------------------- avatars

/** The existing role colours, shared out by name: no new hues. */
const AVATAR_TONES = [
  "bg-accent-tint text-accent border-accent/30",
  "bg-report-tint text-report border-report/30",
  "bg-user-tint text-user border-user/30",
  "bg-ok-tint text-ok border-ok/30",
  "bg-ask-tint text-ask border-ask/30",
];
const AGENT_TEXT = ["text-accent", "text-report", "text-user", "text-ok", "text-ask"];

function toneIndex(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return h % AVATAR_TONES.length;
}

/** The colour a specialist's name is written in (log headers, dividers). */
export function agentColor(name: string | null | undefined): string {
  return name ? AGENT_TEXT[toneIndex(name)] : "text-muted";
}

export function useSpecialists(): Record<string, Specialist> {
  const list = useTeam((s) => s.meta?.specialists);
  return useMemo(() => Object.fromEntries((list ?? []).map((sp) => [sp.name, sp])), [list]);
}

/** A specialist's display title, falling back to its name with spaces. */
export function titleOf(specialists: Record<string, Specialist>, name: string | null | undefined): string {
  if (!name) return "Team";
  if (name === "general_assistant" && !specialists[name]) return "Lead";
  return specialists[name]?.title ?? name.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
}

export function Avatar({ name, title, size = 24, active, className = "" }: { name: string; title?: string; size?: number; active?: boolean; className?: string }) {
  const label = title ?? name;
  const initials = label
    .split(/[\s_]+/)
    .slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase())
    .join("");
  return (
    <span
      title={label}
      style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.4)) }}
      className={`relative inline-flex shrink-0 items-center justify-center rounded-full border font-semibold leading-none transition-shadow duration-200 ${AVATAR_TONES[toneIndex(name)]} ${active ? "ring-2 ring-accent/60 ring-offset-2 ring-offset-panel" : ""} ${className}`}
    >
      {initials || "?"}
    </span>
  );
}

// ------------------------------------------------------------------ time

/** A clock that re-renders its caller every second while `on`. */
export function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

/** 41.2 → "41s", 72 → "1m 12s". */
export function dur(seconds: number | null | undefined): string {
  if (seconds == null || !isFinite(seconds)) return "";
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

/** Ticks from `from` (unix seconds) until unmounted. */
export function LiveTimer({ from, className = "" }: { from: number | null | undefined; className?: string }) {
  const now = useNow(from != null);
  if (from == null) return null;
  return <span className={`font-mono tabular-nums ${className}`}>{dur(now - from)}</span>;
}

/** "3m ago", with the exact time in a tooltip. */
export function RelTime({ ts, className = "" }: { ts: number | null | undefined; className?: string }) {
  useNow(ts != null);
  if (ts == null) return null;
  return (
    <time dateTime={new Date(ts * 1000).toISOString()} title={formatTime(ts)} className={className}>
      {timeAgo(ts)}
    </time>
  );
}

export { formatClock };

// ------------------------------------------------------------- progress

export function Progress({ percent, label, tone = "accent", className = "" }: { percent: number; label: string; tone?: "accent" | "ok" | "err" | "warn"; className?: string }) {
  const p = Math.max(0, Math.min(100, Math.round(percent || 0)));
  const fill = { accent: "bg-accent", ok: "bg-ok", err: "bg-err", warn: "bg-warn" }[tone];
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={p} className={`h-1 overflow-hidden rounded-full bg-fill ${className}`}>
      <div className={`h-full rounded-full transition-[width] duration-200 ease-out motion-reduce:transition-none ${fill}`} style={{ width: `${p}%` }} />
    </div>
  );
}

// -------------------------------------------------------------- markdown

function CodeBlock({ code, lang }: { code: string; lang: string }) {
  const [theme] = useTheme();
  return (
    <div className="group/code relative my-3 overflow-hidden rounded-panel border border-edge bg-code-bg">
      <div className="flex items-center justify-between border-b border-edge-soft py-1 pl-3 pr-1.5">
        <span className="font-mono text-10 uppercase tracking-wide text-faint">{lang || "text"}</span>
        <CopyButton text={code} />
      </div>
      <Highlight code={code} language={lang || "text"} theme={theme === "dark" ? themes.vsDark : themes.github}>
        {({ tokens, getLineProps, getTokenProps }) => (
          <pre className="overflow-x-auto font-mono text-12 leading-[1.6]" style={{ background: "transparent", margin: 0, border: 0, borderRadius: 0, padding: "10px 12px" }}>
            {tokens.map((line, i) => (
              <div key={i} {...getLineProps({ line })}>
                {line.map((token, k) => (
                  <span key={k} {...getTokenProps({ token })} />
                ))}
              </div>
            ))}
          </pre>
        )}
      </Highlight>
    </div>
  );
}

/** Answers and hand-offs: headings, tables with tabular figures, code with syntax colour and a copy button. */
export function Md({ children, className = "" }: { children: string; className?: string }) {
  return (
    <div className={`markdown team-md ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          pre: ({ children: c }) => <>{c}</>,
          code: ({ className: cls, children: c }) => {
            const text = String(c ?? "");
            const lang = /language-([\w-]+)/.exec(cls ?? "")?.[1];
            if (!lang && !text.includes("\n")) return <code>{c}</code>;
            return <CodeBlock code={text.replace(/\n$/, "")} lang={lang ?? ""} />;
          },
          a: ({ href, children: c }) => (
            <a href={href} target="_blank" rel="noreferrer noopener">
              {c}
            </a>
          ),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}

// ---------------------------------------------------------- folded output

/** Long monospace content (tool output, code): folded past `lines`, with a copy button. */
export function Fold({ text, lines = 8, tone = "default", className = "" }: { text: string; lines?: number; tone?: "default" | "err"; className?: string }) {
  const [open, setOpen] = useState(false);
  const all = useMemo(() => text.replace(/\s+$/, "").split("\n"), [text]);
  const long = all.length > lines;
  const shown = open || !long ? all : all.slice(0, lines);
  return (
    <div className={`overflow-hidden rounded-card border bg-code-bg ${tone === "err" ? "border-err/30" : "border-edge"} ${className}`}>
      {/* an error is read, not scanned: it wraps instead of scrolling sideways */}
      <pre className={`max-h-80 overflow-auto px-2.5 py-2 font-mono text-11 leading-[1.55] ${tone === "err" ? "whitespace-pre-wrap break-words text-err" : "text-fg"}`}>{shown.join("\n")}</pre>
      <div className="flex items-center justify-between gap-2 border-t border-edge-soft px-2 py-1">
        {long ? (
          <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className={`rounded px-1 text-11 text-accent hover:underline ${FOCUS}`}>
            {open ? "Show less" : `Show ${all.length - lines} more lines`}
          </button>
        ) : (
          <span className="text-10 text-faint">{all.length === 1 ? "1 line" : `${all.length} lines`}</span>
        )}
        <CopyButton text={text} />
      </div>
    </div>
  );
}
