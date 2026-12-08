"use client";

/**
 * The inspector: the side panel for the focused run (docs/inte.md §4 "Runs",
 * §6). Plan is the plan document, always expanded; Activity is the event log;
 * Report and Files are read from the run's endpoints, which exist only
 * while the run is in the server's memory.
 */

import { useEffect, useState, type ReactNode } from "react";
import { useChrome } from "./chrome";
import { Button, CloseIcon, FOCUS, FileIcon, IconButton, SkeletonRows } from "@/components/ui";
import { formatBytes, formatTokens } from "@/lib/format";
import { errorText, planOf, team, useTeam } from "@/lib/team/store";
import type { AssistantMessage, RunFile, RunReport } from "@/lib/team/types";
import { ActivityLog } from "./activity";
import { Fold, LiveTimer, Md, RelTime, StatusChip, dur, statusKey, titleOf, useSpecialists } from "./bits";
import { useFileReader } from "./file-reader";
import { LeadLine, PlanView } from "./plan";

type Tab = "plan" | "activity" | "report" | "files";
const TABS: { id: Tab; label: string }[] = [
  { id: "plan", label: "Plan" },
  { id: "activity", label: "Activity" },
  { id: "report", label: "Report" },
  { id: "files", label: "Files" },
];

function Heading({ children }: { children: ReactNode }) {
  return <h3 className="mb-1.5 mt-5 text-10 font-semibold uppercase tracking-wide text-faint first:mt-0">{children}</h3>;
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-12">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted">{k}</dt>
          <dd className="min-w-0 break-words tabular-nums text-fg">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Loading, error and "gone" states for a run endpoint, so no tab is ever blank. */
function useRunResource<T>(runId: string, path: string, refreshKey: unknown): { data: T | null; error: string | null; gone: boolean; reload: () => void } {
  const [state, setState] = useState<{ data: T | null; error: string | null; gone: boolean }>({ data: null, error: null, gone: false });
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    team.api.request<T>("GET", `/api/runs/${encodeURIComponent(runId)}${path}`).then(
      (data) => live && setState({ data, error: null, gone: false }),
      (e: unknown) => live && setState((s) => ({ data: s.data, error: errorText(e), gone: (e as { status?: number }).status === 404 })),
    );
    return () => {
      live = false;
    };
  }, [runId, path, refreshKey, n]);
  return { ...state, reload: () => setN((x) => x + 1) };
}

function Gone({ what }: { what: string }) {
  return (
    <div className="rounded-panel border border-dashed border-edge px-4 py-6 text-center">
      <p className="text-13 font-medium text-fg">The {what} is no longer available</p>
      <p className="mx-auto mt-1 max-w-[34ch] text-12 leading-[17px] text-muted">Live runs are kept in the server&apos;s memory and this one is from before its last restart. The answer and the plan were saved with the conversation.</p>
    </div>
  );
}

function Failed({ error, reload }: { error: string; reload: () => void }) {
  return (
    <div className="rounded-panel border border-err/30 bg-err-tint p-3 text-12" role="alert">
      <div className="font-semibold text-err">This could not be loaded</div>
      <p className="mt-0.5 text-muted">{error}</p>
      <Button size="sm" className="mt-2" onClick={reload}>
        Try again
      </Button>
    </div>
  );
}

// ------------------------------------------------------------------ tabs

function PlanTab({ runId, message }: { runId: string; message: AssistantMessage | undefined }) {
  const specialists = useSpecialists();
  const plan = useTeam((s) => planOf(s, runId, message));
  const run = useTeam((s) => s.runs[runId]);
  const est = run?.estimate ?? {};
  const usage = run?.usage ?? message?.usage ?? {};
  const routing = run?.routing ?? message?.routing;
  const live = !!run?.is_running;
  return (
    <div>
      {plan?.has_plan ? (
        <PlanView plan={plan} />
      ) : live ? (
        <LeadLine state={plan?.state ?? "lead"} />
      ) : (
        <p className="text-13 leading-[19px] text-muted">The lead answered this message itself, so no team was convened and there is no plan.</p>
      )}
      <Heading>Progress</Heading>
      <Facts
        rows={[
          ["Status", <StatusChip key="s" status={run ? (live ? run.status : (run.outcome ?? run.status)) : (message?.outcome ?? message?.status)} />],
          ["Steps", plan?.has_plan ? `${plan.progress?.done ?? 0} of ${plan.progress?.total ?? 0}` : "none"],
          ["Elapsed", live ? <LiveTimer key="t" from={run?.started} /> : dur(est.elapsed_s ?? message?.elapsed_s) || "not recorded"],
          ...(live && est.estimated_remaining_s != null ? ([["Remaining", `about ${dur(est.estimated_remaining_s)}`]] as [string, ReactNode][]) : []),
          ["Model calls", String(usage.calls ?? 0)],
          ["Tokens", `${formatTokens(usage.input_tokens ?? 0)} in / ${formatTokens(usage.output_tokens ?? 0)} out`],
        ]}
      />
      {routing?.pattern && (
        <>
          <Heading>Routing</Heading>
          <p className="text-12 leading-[17px] text-fg">
            <span className="font-mono text-11">{routing.pattern}</span>
            {(routing.specialists ?? []).length > 0 && <span className="text-muted"> · {(routing.specialists ?? []).map((n) => titleOf(specialists, n)).join(", ")}</span>}
          </p>
          {routing.reason && <p className="mt-0.5 text-12 leading-[17px] text-muted">{routing.reason}</p>}
          {(routing.source || routing.confidence != null) && (
            <p className="mt-0.5 text-11 text-faint">
              {routing.source ? `decided by: ${routing.source}` : ""}
              {routing.source && routing.confidence != null ? " · " : ""}
              {routing.confidence != null ? `confidence ${Number(routing.confidence).toFixed(2)}` : ""}
            </p>
          )}
        </>
      )}
    </div>
  );
}

function ActivityTab({ runId }: { runId: string }) {
  const rows = useTeam((s) => s.events[runId]);
  const live = useTeam((s) => !!s.runs[runId]?.is_running);
  const known = useTeam((s) => !!s.runs[runId]);
  const verbose = useTeam((s) => s.settings?.verbose ?? false);
  if (!known && !rows?.length) return <Gone what="activity log" />;
  return <ActivityLog rows={rows} verbose={verbose} live={live} />;
}

function FileList({ files }: { files: RunFile[] }) {
  const read = useFileReader();
  return (
    <ul className="divide-y divide-edge-soft rounded-panel border border-edge-soft">
      {files.map((f) => (
        <li key={f.path}>
          <button type="button" onClick={() => read(f.path)} className={`flex w-full items-center gap-2 px-2.5 py-2 text-left transition-colors hover:bg-hover ${FOCUS}`}>
            <FileIcon size={13} className="shrink-0 text-muted" />
            <span className="min-w-0 flex-1 truncate font-mono text-11 text-accent">{f.path}</span>
            <span className="shrink-0 text-10 tabular-nums text-faint">
              {f.size != null ? formatBytes(f.size) : ""}
              {f.mtime ? " · " : ""}
              <RelTime ts={f.mtime} />
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function ReportTab({ runId, running }: { runId: string; running: boolean }) {
  const specialists = useSpecialists();
  const { data, error, gone, reload } = useRunResource<RunReport>(runId, "/report", running);
  if (gone) return <Gone what="report" />;
  if (error && !data) return <Failed error={error} reload={reload} />;
  if (!data) return <SkeletonRows rows={6} />;
  const r = data.result ?? {};
  const usage = r.usage ?? data.run?.usage ?? {};
  const a = data.attribution;
  const routing = data.run?.routing;
  return (
    <div>
      <Heading>Outcome</Heading>
      <Facts
        rows={[
          ["Outcome", <StatusChip key="o" status={running ? data.run?.status : (r.outcome ?? data.run?.status)} />],
          ["Shape", routing?.pattern ? `${routing.pattern}${(routing.specialists ?? []).length ? ` · ${(routing.specialists ?? []).map((n) => titleOf(specialists, n)).join(", ")}` : ""}` : "not recorded"],
          ["Duration", dur(data.estimate?.elapsed_s ?? data.run?.estimate?.elapsed_s) || "not recorded"],
          ["Usage", `${usage.calls ?? 0} calls · ${formatTokens(usage.input_tokens ?? 0)} in / ${formatTokens(usage.output_tokens ?? 0)} out`],
        ]}
      />
      {r.error && (
        <div className="mt-2.5">
          <Fold text={r.error} tone="err" lines={6} />
        </div>
      )}
      {a?.text && statusKey(a.outcome) !== "completed" && a.outcome !== "running" && (
        <>
          <Heading>Why it ended</Heading>
          <p className="text-12 leading-[17px] text-fg">{a.text}</p>
          {(a.chain ?? []).slice(0, 8).map((l, i) => (
            <p key={i} className="mt-1 text-11 leading-[16px] text-muted">
              <span className="font-mono text-faint">{l.kind}</span> {titleOf(specialists, l.agent)}: {l.detail}
            </p>
          ))}
        </>
      )}
      {data.confidence?.text && (
        <>
          <Heading>Confidence and sources</Heading>
          <p className="whitespace-pre-wrap text-12 leading-[17px] text-fg">{data.confidence.text}</p>
        </>
      )}
      {data.story && (
        <>
          <Heading>Story</Heading>
          <Md className="!text-12">{data.story}</Md>
        </>
      )}
      {(data.answers ?? []).length > 0 && (
        <>
          <Heading>Your answers</Heading>
          <ul className="space-y-1 text-12">
            {(data.answers ?? []).map((x, i) => (
              <li key={i} className="flex items-baseline justify-between gap-3">
                <span className="text-muted">
                  {x.kind}
                  {x.tool ? ` · ${x.tool}` : ""}
                </span>
                <span className="min-w-0 truncate text-fg" title={x.answer}>
                  {x.answer} <span className="text-faint">({x.via})</span>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {(data.files ?? []).length > 0 && (
        <>
          <Heading>Files changed</Heading>
          <FileList files={(data.files ?? []).slice(0, 40)} />
        </>
      )}
    </div>
  );
}

function FilesTab({ runId, refresh }: { runId: string; refresh: unknown }) {
  const { data, error, gone, reload } = useRunResource<{ files: RunFile[] }>(runId, "/files", refresh);
  if (gone) return <Gone what="file list" />;
  if (error && !data) return <Failed error={error} reload={reload} />;
  if (!data) return <SkeletonRows rows={4} />;
  if (!data.files?.length) {
    return (
      <div className="rounded-panel border border-dashed border-edge px-4 py-6 text-center">
        <FileIcon size={18} className="mx-auto text-faint" />
        <p className="mt-2 text-13 font-medium text-fg">No files yet</p>
        <p className="mt-0.5 text-12 text-muted">Files the team writes during this run are listed here.</p>
      </div>
    );
  }
  return <FileList files={data.files} />;
}

// ------------------------------------------------------------- inspector

export function Inspector({ onClose }: { onClose: () => void }) {
  const runId = useTeam((s) => s.focusRun);
  const conv = useTeam((s) => s.conv);
  const run = useTeam((s) => (s.focusRun ? s.runs[s.focusRun] : undefined));
  const chrome = useChrome();
  const tab: Tab = TABS.some((t) => t.id === chrome.tab) ? (chrome.tab as Tab) : "plan";
  const setTab = chrome.setTab;
  const message = conv?.messages.find((m): m is AssistantMessage => m.role === "assistant" && m.run_id === runId);
  const running = !!run?.is_running;
  // file reads follow the run: refetched as events arrive (coarsely) and when it ends
  const refresh = `${running}:${Math.floor((run?.n_events ?? 0) / 10)}`;

  return (
    <aside aria-label="Run inspector" className="flex h-full w-full flex-col bg-panel">
      <div className="flex items-center gap-1 border-b border-edge pl-3 pr-1.5">
        <div role="tablist" aria-label="Run details" className="flex min-w-0 flex-1 gap-0.5 overflow-x-auto">
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              type="button"
              id={`inspector-tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls="inspector-panel"
              onClick={() => setTab(t.id)}
              className={`-mb-px shrink-0 border-b-2 px-2.5 py-2.5 text-12 transition-colors duration-150 ${tab === t.id ? "border-accent font-medium text-fg" : "border-transparent text-muted hover:text-fg"} ${FOCUS}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <IconButton label="Close the inspector (Esc)" size={26} onClick={onClose}>
          <CloseIcon size={14} />
        </IconButton>
      </div>
      <div id="inspector-panel" role="tabpanel" aria-labelledby={`inspector-tab-${tab}`} className="min-h-0 flex-1 overflow-y-auto p-4">
        {!runId ? (
          <div className="rounded-panel border border-dashed border-edge px-4 py-8 text-center">
            <p className="text-13 font-medium text-fg">Nothing to inspect yet</p>
            <p className="mx-auto mt-1 max-w-[30ch] text-12 leading-[17px] text-muted">Send the team a message. Its plan, activity and files appear here as the run works.</p>
          </div>
        ) : (
          <div key={`${runId}:${tab}`} className="animate-fade-in-fast motion-reduce:animate-none">
            {tab === "plan" && <PlanTab runId={runId} message={message} />}
            {tab === "activity" && <ActivityTab runId={runId} />}
            {tab === "report" && <ReportTab runId={runId} running={running} />}
            {tab === "files" && <FilesTab runId={runId} refresh={refresh} />}
          </div>
        )}
      </div>
    </aside>
  );
}
