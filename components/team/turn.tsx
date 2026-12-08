"use client";

/**
 * One exchange in the conversation: the person's message, and the team's turn
 * (docs/inte.md §6, §7, §11). In a turn, top to bottom: who is on it and its
 * status, the work as a quiet stream (thinking and tool calls folded to one
 * line each, a compact plan checklist between them), any card waiting on the
 * person, then the answer. The detailed plan and the full log live in the
 * inspector.
 */

import { memo, useState } from "react";
import { Button, ChevronDownIcon, ChevronRightIcon, FOCUS, FileIcon, InfoIcon, PencilIcon, RefreshIcon } from "@/components/ui";
import { formatBytes, formatTokens } from "@/lib/format";
import { planOf, team, useTeam } from "@/lib/team/store";
import type { AssistantMessage, Card, EventRow, PlanDoc, RunSummary, UserMessage } from "@/lib/team/types";
import { Avatar, Fold, LiveTimer, Md, RelTime, StatusChip, dur, statusKey, titleOf, useSpecialists } from "./bits";
import { AnswerRecord, RequestCard } from "./cards";
import { Enter, Work } from "./stream";
import type { Note } from "@/lib/team/store";

const NO_CARDS: Card[] = [];
const NO_NOTES: Note[] = [];

// ------------------------------------------------------------ the person

export function UserBubble({ text, attachments, ts, sending }: { text: string; attachments?: UserMessage["attachments"]; ts?: number; sending?: boolean }) {
  return (
    <div className={`flex flex-col items-end gap-1 ${sending ? "opacity-70" : ""} animate-step-in motion-reduce:animate-none`}>
      <div className="max-w-[min(85%,640px)] whitespace-pre-wrap break-words rounded-composer rounded-br-chip border border-user/20 bg-user-tint px-3.5 py-2.5 text-14 leading-[21px] text-fg">{text}</div>
      <div className="flex flex-wrap items-center justify-end gap-1.5 text-11 text-faint">
        {(attachments ?? []).map((a) => (
          <span key={a.name} className="inline-flex items-center gap-1 rounded-chip border border-edge bg-panel px-1.5 py-0.5 text-muted">
            <FileIcon size={11} />
            {a.name}
            {a.size != null && <span className="text-faint">{formatBytes(a.size)}</span>}
          </span>
        ))}
        {sending ? <span>Sending…</span> : <RelTime ts={ts} />}
      </div>
    </div>
  );
}

// --------------------------------------------------------------- failure

const FAIL_TITLE: Record<string, string> = {
  failed: "The run failed",
  error: "The run stopped on an error",
  cancelled: "The run was cancelled",
  max_iterations: "The run hit its step limit",
  max_corrections: "The run stopped after too many errors",
  blocked: "The run was blocked",
};

function Failure({ m, run, plan, onRetry, onEdit }: { m: AssistantMessage; run: RunSummary | undefined; plan: PlanDoc | null; onRetry?: () => void; onEdit?: () => void }) {
  const specialists = useSpecialists();
  const [chain, setChain] = useState(false);
  const outcome = (run?.outcome ?? m.outcome ?? run?.status ?? m.status ?? "failed").toLowerCase();
  const cancelled = outcome === "cancelled";
  const error = run?.error ?? m.error;
  const why = m.why;
  const failed = plan?.stages.flatMap((s) => s.steps).find((s) => statusKey(s.status) === "failed");
  const links = why?.chain ?? [];
  return (
    <div className={`rounded-composer border p-3.5 ${cancelled ? "border-edge bg-raised/50" : "border-err/40 bg-err-tint"}`} role={cancelled ? "status" : "alert"}>
      <div className={`text-14 font-semibold ${cancelled ? "text-fg" : "text-err"}`}>{FAIL_TITLE[outcome] ?? "The run stopped"}</div>
      {failed && (
        <p className="mt-1.5 text-13 leading-[19px] text-fg">
          <span className="text-muted">Where:</span> step {failed.index}, {titleOf(specialists, failed.specialist || failed.id)}
          {failed.objective ? ` (${failed.objective})` : ""}
        </p>
      )}
      {why?.text && (
        <p className="mt-1.5 text-13 leading-[19px] text-fg">
          <span className="text-muted">Why:</span> {why.text}
        </p>
      )}
      {error && !cancelled && (
        <div className="mt-2.5">
          <Fold text={error} tone="err" lines={6} />
        </div>
      )}
      {!why?.text && !error && !failed && <p className="mt-1.5 text-13 text-muted">The server gave no reason for stopping.</p>}
      {links.length > 0 && (
        <div className="mt-2">
          <button type="button" onClick={() => setChain((o) => !o)} aria-expanded={chain} className={`inline-flex items-center gap-1 rounded text-11 text-muted hover:text-fg ${FOCUS}`}>
            {chain ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
            How it got there ({links.length})
          </button>
          {chain && (
            <ol className="mt-1.5 space-y-1 border-l border-edge pl-3 text-12 text-muted">
              {links.slice(0, 8).map((l, i) => (
                <li key={i}>
                  <span className="font-mono text-11 text-faint">{l.kind}</span> {titleOf(specialists, l.agent)}: {l.detail}
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
      {(onRetry || onEdit) && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-12 text-muted">What you can do:</span>
          {onRetry && (
            <Button size="sm" onClick={onRetry}>
              <RefreshIcon size={13} />
              Try again
            </Button>
          )}
          {onEdit && (
            <Button size="sm" variant="ghost" onClick={onEdit}>
              <PencilIcon size={13} />
              Edit the request
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------- turn

/** Under the answer: how long it took, what it cost, and the way to everything else. */
function Foot({ rows, live, run, m, onInspect }: { rows: EventRow[] | undefined; live: boolean; run: RunSummary | undefined; m: AssistantMessage; onInspect: () => void }) {
  const usage = run?.usage ?? m.usage ?? {};
  const elapsed = run?.estimate?.elapsed_s ?? m.elapsed_s;
  const has = (rows?.length ?? 0) > 0;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-11 text-faint">
        <span className="tabular-nums text-muted">{live && run?.started ? <LiveTimer from={run.started} /> : dur(elapsed) ? `Took ${dur(elapsed)}` : "No timing"}</span>
        {!has && usage.calls ? <span className="tabular-nums">· {usage.calls} model call{usage.calls === 1 ? "" : "s"}</span> : null}
        {(usage.input_tokens || usage.output_tokens) ? (
          <span className="tabular-nums" title={`${(usage.input_tokens ?? 0).toLocaleString()} tokens in, ${(usage.output_tokens ?? 0).toLocaleString()} tokens out`}>
            · {formatTokens(usage.input_tokens)} tokens in, {formatTokens(usage.output_tokens)} out
          </span>
        ) : null}
        <button type="button" onClick={onInspect} title="Open the plan, full activity, report and files of this run" className={`ml-auto inline-flex items-center gap-0.5 rounded px-1 text-muted hover:text-fg hover:underline ${FOCUS}`}>
          Full activity, report and files
          <ChevronRightIcon size={11} />
        </button>
      </div>
      {!has && !live && (
        <p className="mt-1 flex items-start gap-1.5 text-11 text-faint">
          <InfoIcon size={12} className="mt-0.5 shrink-0" />
          This run is no longer in the server&apos;s memory, so its step-by-step log is not available. The answer and the plan above were saved with the conversation.
        </p>
      )}
    </div>
  );
}

export const Turn = memo(function Turn({ m, onRetry, onEdit, onInspect }: { m: AssistantMessage; onRetry?: () => void; onEdit?: () => void; onInspect: (runId: string, tab?: string) => void }) {
  const specialists = useSpecialists();
  const run = useTeam((s) => s.runs[m.run_id]);
  const plan = useTeam((s) => planOf(s, m.run_id, m));
  const rows = useTeam((s) => s.events[m.run_id]);
  const cards = useTeam((s) => s.pending[m.run_id]) ?? NO_CARDS;
  const records = useTeam((s) => s.records[m.run_id]) ?? NO_NOTES;
  const notes = useTeam((s) => s.notes[m.run_id]) ?? NO_NOTES;

  const live = !!run?.is_running;
  const status = run?.status ?? m.status ?? "ended";
  const outcome = run?.outcome ?? m.outcome ?? null;
  const awaiting = statusKey(status) === "awaiting" || cards.length > 0;
  const summary = run?.summary ?? m.summary;
  const routing = (plan?.has_plan ? run?.routing : null) ?? run?.routing ?? m.routing ?? {};
  const members = (plan?.has_plan ? plan.stages.flatMap((s) => s.steps.map((x) => x.specialist || x.id)) : (routing.specialists ?? [])).filter((n, i, a) => n && n !== "general_assistant" && a.indexOf(n) === i);
  const ended = !live && !awaiting;
  const failedEnd = ended && !!outcome && statusKey(outcome) !== "completed";
  const reading = live && !awaiting && !(plan?.has_plan) && !summary;
  const shown = statusKey(live || awaiting ? status : (outcome ?? status));
  // a turn that was seen working animates what arrives in it; one loaded finished does not
  const [sawWorking] = useState(!ended);

  return (
    <article data-run={m.run_id} aria-label="The team's turn" className="group/turn relative animate-step-in motion-reduce:animate-none">
      <header className="mb-3 flex flex-wrap items-center gap-2">
        <Avatar name="general_assistant" title={titleOf(specialists, "general_assistant")} size={24} active={reading} />
        <span className="text-13 font-semibold text-fg">{members.length ? "Team" : "Lead"}</span>
        {members.length > 0 && (
          <span className="flex items-center -space-x-1.5" aria-label={`Specialists: ${members.map((n) => titleOf(specialists, n)).join(", ")}`}>
            {members.slice(0, 5).map((n) => (
              <Avatar key={n} name={n} title={titleOf(specialists, n)} size={20} className="ring-2 ring-panel" />
            ))}
            {members.length > 5 && <span className="pl-2.5 text-11 text-faint">+{members.length - 5}</span>}
          </span>
        )}
        {routing.reason && !plan?.has_plan && !reading && <span className="hidden min-w-0 truncate text-12 text-muted sm:inline" title={routing.reason}>{routing.reason}</span>}
        <span className="ml-auto flex items-center gap-2">
          <RelTime ts={m.ts ?? m.started} className="text-11 text-faint" />
          <StatusChip status={shown} word={live && statusKey(status) === "paused" ? "paused" : undefined} />
        </span>
      </header>

      <div className="space-y-3">
        <Work rows={rows} plan={plan} live={live} working={!ended} reading={reading} summary={summary} elapsed={run?.estimate?.elapsed_s ?? m.elapsed_s} onPlanDetails={() => onInspect(m.run_id, "plan")} />

        {records.map((r, i) => (
          <Enter key={i} on={sawWorking}>
            <AnswerRecord text={r.text} />
          </Enter>
        ))}
        {cards.map((c) => (
          <RequestCard key={c.id} runId={m.run_id} card={c} />
        ))}

        {summary ? (
          <div className={`pt-0.5 ${sawWorking ? "animate-step-in motion-reduce:animate-none" : ""}`}>
            {(plan?.has_plan || (rows?.length ?? 0) > 2) && <div className="mb-1.5 text-10 font-semibold uppercase tracking-wide text-faint">Answer</div>}
            <Md className="team-answer">{summary}</Md>
          </div>
        ) : failedEnd ? null : ended ? (
          <p className="text-13 text-muted">The run ended without an answer.</p>
        ) : null}

        {failedEnd && (
          <Enter on={sawWorking}>
            <Failure m={m} run={run} plan={plan} onRetry={onRetry} onEdit={onEdit} />
          </Enter>
        )}

        {notes.map((n, i) => (
          <p key={i} className="flex items-start gap-1.5 rounded-card bg-raised/60 px-2.5 py-1.5 text-12 text-muted">
            <InfoIcon size={12} className="mt-0.5 shrink-0" />
            {n.text}
          </p>
        ))}

        <div className="border-t border-edge-soft pt-2.5">
          <Foot rows={rows} live={live} run={run} m={m} onInspect={() => onInspect(m.run_id, "activity")} />
        </div>
      </div>
    </article>
  );
});

export function focusRunInInspector(runId: string) {
  team.focus(runId);
}
