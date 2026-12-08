"use client";

/**
 * The pages beside the chat: who is on the team (`meta.specialists`), past
 * specialist sessions (`/api/history`), and what the team changed on disk
 * (`/api/changes`). Each has its own loading, empty and error state.
 */

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowLeftIcon, Badge, Button, CheckIcon, ChevronDownIcon, FOCUS, HistoryIcon, RefreshIcon, SearchIcon, Skeleton } from "@/components/ui";
import { errorText, team, useTeam, workingRunOf } from "@/lib/team/store";
import type { HistorySession, Specialist } from "@/lib/team/types";
import { Avatar, Fold, RelTime, StatusChip, dur } from "./bits";

function Page({ title, lead, actions, children }: { title: string; lead: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[920px] px-5 py-8">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-18 font-semibold text-fg">{title}</h1>
            <p className="mt-1 max-w-[64ch] text-13 leading-[19px] text-muted">{lead}</p>
          </div>
          {actions}
        </div>
        {children}
      </div>
    </div>
  );
}

function LoadError({ what, error, retry }: { what: string; error: string; retry: () => void }) {
  return (
    <div className="rounded-panel border border-err/30 bg-err-tint p-4" role="alert">
      <div className="text-13 font-semibold text-err">{what} could not be loaded</div>
      <p className="mt-1 text-12 text-muted">{error}</p>
      <Button size="sm" className="mt-3" onClick={retry}>
        Try again
      </Button>
    </div>
  );
}

function useLoad<T>(path: string): { data: T | null; error: string | null; loading: boolean; reload: () => void } {
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    team.api.request<T>("GET", path).then(
      (data) => live && setState({ data, error: null, loading: false }),
      (e: unknown) => live && setState((s) => ({ data: s.data, error: errorText(e), loading: false })),
    );
    return () => {
      live = false;
    };
  }, [path, n]);
  return {
    ...state,
    reload: () => {
      setState((s) => ({ ...s, loading: true }));
      setN((x) => x + 1);
    },
  };
}

// ------------------------------------------------------------------- team

type Sp = Specialist;

const pretty = (s: string) => s.replace(/[_-]+/g, " ").replace(/^./, (c) => c.toUpperCase());
const isLead = (sp: Sp) => sp.name === "general_assistant" || (sp.roles ?? []).includes("generalist");

/** Short capabilities read as chips; sentences read as a checklist, folded past three. */
function Capabilities({ list }: { list: string[] }) {
  const [all, setAll] = useState(false);
  if (!list.length) return null;
  const label = <div className="mb-1.5 text-10 font-semibold uppercase tracking-wide text-faint">What it can do</div>;
  if (list.every((c) => c.length <= 28)) {
    return (
      <div className="mt-3">
        {label}
        <div className="flex flex-wrap gap-1">
          {list.map((c) => (
            <span key={c} className="rounded-chip border border-edge-soft bg-raised px-1.5 py-0.5 text-11 text-muted">
              {c}
            </span>
          ))}
        </div>
      </div>
    );
  }
  const shown = all ? list : list.slice(0, 3);
  return (
    <div className="mt-3">
      {label}
      <ul className="space-y-1.5">
        {shown.map((c) => (
          <li key={c} className="flex items-start gap-2 text-12 leading-[17px] text-muted">
            <CheckIcon size={12} className="mt-0.5 shrink-0 text-ok" />
            <span className="min-w-0">{pretty(c.trim().replace(/\.$/, ""))}</span>
          </li>
        ))}
      </ul>
      {list.length > 3 && (
        <button type="button" onClick={() => setAll((o) => !o)} aria-expanded={all} className={`mt-2 inline-flex items-center gap-1 rounded text-11 text-accent hover:underline ${FOCUS}`}>
          <ChevronDownIcon size={12} className={`transition-transform duration-150 ${all ? "rotate-180" : ""}`} />
          {all ? "Show fewer" : `Show ${list.length - 3} more`}
        </button>
      )}
    </div>
  );
}

function Working() {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-accent/30 bg-accent-tint px-2 py-0.5 text-11 font-medium text-accent" role="status">
      <span className="relative flex h-1.5 w-1.5" aria-hidden>
        <span className="absolute inset-0 rounded-full bg-accent animate-ping-soft motion-reduce:animate-none" />
        <span className="relative h-1.5 w-1.5 rounded-full bg-accent" />
      </span>
      working now
    </span>
  );
}

function SpecialistCard({ sp, working, lead = false }: { sp: Sp; working: boolean; lead?: boolean }) {
  const roles = (sp.roles ?? []).filter((r) => r && r !== sp.name);
  return (
    <li className={`flex flex-col rounded-panel border bg-panel p-4 shadow-hair transition-[border-color,box-shadow] duration-200 hover:border-edge hover:shadow-card ${working ? "border-accent/40" : lead ? "border-edge" : "border-edge-soft"}`}>
      <div className="flex items-start gap-3">
        <Avatar name={sp.name} title={sp.title} size={lead ? 40 : 36} active={working} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className={`truncate font-semibold text-fg ${lead ? "text-16" : "text-14"}`}>{sp.title}</h3>
            {lead && (
              <Badge tone="accent" className="!py-0 !text-10" title="Every message goes to the lead first">
                lead
              </Badge>
            )}
            {sp.core && !lead && (
              <Badge tone="neutral" className="!py-0 !text-10" title="Part of the core team: always available to the lead">
                core
              </Badge>
            )}
          </div>
          <div className="mt-0.5 truncate text-12 text-muted">{[sp.group && !lead ? pretty(sp.group) : null, ...roles.map(pretty)].filter(Boolean).join(" · ") || (lead ? "Leads the team" : "Specialist")}</div>
        </div>
        {working && <Working />}
      </div>
      {sp.description && <p className={`mt-3 leading-[20px] text-fg ${lead ? "max-w-[72ch] text-14" : "text-13"}`}>{sp.description}</p>}
      <Capabilities list={sp.capabilities ?? []} />
      <div className="mt-auto pt-3">
        <div className="truncate border-t border-edge-soft pt-2.5 font-mono text-11 text-faint" title="The name the backend knows this specialist by, and where it is defined">
          {sp.name}
          {sp.source ? ` · ${sp.source}` : ""}
        </div>
      </div>
    </li>
  );
}

const FLOW = [
  { title: "You ask", text: "Describe the outcome you want." },
  { title: "The lead plans", text: "It answers alone, or splits the work into steps." },
  { title: "Specialists work", text: "Each step goes to the one whose skills fit." },
  { title: "The lead answers", text: "It reviews the results and reports back." },
];

function Flow() {
  return (
    <ol aria-label="How the team works" className="mb-7 grid gap-px overflow-hidden rounded-panel border border-edge bg-edge-soft sm:grid-cols-4">
      {FLOW.map((f, i) => (
        <li key={f.title} className="flex items-start gap-2.5 bg-panel px-3.5 py-3">
          <span className="mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-edge bg-raised font-mono text-10 text-muted">{i + 1}</span>
          <span className="min-w-0">
            <span className="block text-13 font-semibold text-fg">{f.title}</span>
            <span className="mt-0.5 block text-12 leading-[17px] text-muted">{f.text}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

export function TeamPage() {
  const specialists = useTeam((s) => s.meta?.specialists);
  const runs = useTeam((s) => s.runs);
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<string | null>(null);

  const busy = useMemo(() => new Set(workingRunOf(runs)?.running_agents ?? []), [runs]);
  const lead = useMemo(() => (specialists ?? []).find(isLead), [specialists]);
  const others = useMemo(() => (specialists ?? []).filter((sp) => sp !== lead), [specialists, lead]);
  const groupNames = useMemo(() => [...new Set(others.map((sp) => sp.group || "other"))], [others]);

  const q = query.trim().toLowerCase();
  const matches = (sp: Sp) => !q || [sp.title, sp.name, sp.description, sp.group, ...(sp.capabilities ?? []), ...(sp.roles ?? [])].some((t) => t?.toLowerCase().includes(q));
  const shown = others.filter((sp) => (!group || (sp.group || "other") === group) && matches(sp));
  const groups = groupNames.map((g) => [g, shown.filter((sp) => (sp.group || "other") === g)] as const).filter(([, list]) => list.length);
  const showLead = !!lead && !group && matches(lead);
  const total = specialists?.length ?? 0;
  const chip = (on: boolean) => `inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-12 transition-colors ${on ? "border-accent/40 bg-accent-tint text-accent" : "border-edge bg-panel text-muted hover:bg-hover hover:text-fg"} ${FOCUS}`;

  return (
    <Page title="Team" lead="The specialists the lead can hand work to. For each message the lead picks who is needed and in what shape; you can also name a shape in the composer.">
      {!total ? (
        <div className="rounded-panel border border-dashed border-edge px-4 py-10 text-center">
          <p className="text-13 font-medium text-fg">No specialists are registered</p>
          <p className="mt-1 text-12 text-muted">The backend reported an empty team.</p>
        </div>
      ) : (
        <>
          <Flow />

          <div className="mb-5 flex flex-wrap items-center gap-2">
            <label className="relative min-w-[200px] flex-1 sm:max-w-[280px]">
              <span className="sr-only">Search the team</span>
              <SearchIcon size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name or skill" className={`h-8 w-full rounded-md border border-edge bg-panel pl-8 pr-2.5 text-13 text-fg placeholder:text-faint ${FOCUS}`} />
            </label>
            {groupNames.length > 1 && (
              <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto" role="group" aria-label="Filter by group">
                <button type="button" onClick={() => setGroup(null)} aria-pressed={!group} className={chip(!group)}>
                  All <span className="tabular-nums opacity-70">{total}</span>
                </button>
                {groupNames.map((g) => (
                  <button key={g} type="button" onClick={() => setGroup(group === g ? null : g)} aria-pressed={group === g} className={chip(group === g)}>
                    {pretty(g)} <span className="tabular-nums opacity-70">{others.filter((sp) => (sp.group || "other") === g).length}</span>
                  </button>
                ))}
              </div>
            )}
            {busy.size > 0 && <span className="ml-auto text-12 text-muted">{busy.size} working now</span>}
          </div>

          {!showLead && !groups.length ? (
            <div className="rounded-panel border border-dashed border-edge px-4 py-10 text-center">
              <p className="text-13 font-medium text-fg">No specialist matches</p>
              <p className="mt-1 text-12 text-muted">Nobody on the team fits {q ? `"${query.trim()}"` : "this filter"}.</p>
              <Button
                size="sm"
                className="mt-3"
                onClick={() => {
                  setQuery("");
                  setGroup(null);
                }}
              >
                Show everyone
              </Button>
            </div>
          ) : (
            <div className="space-y-7">
              {showLead && lead && (
                <ul>
                  <SpecialistCard sp={lead} working={busy.has(lead.name)} lead />
                </ul>
              )}
              {groups.map(([g, list]) => (
                <section key={g} aria-label={pretty(g)}>
                  <h2 className="mb-2.5 flex items-center gap-2 text-12 font-semibold text-fg">
                    {pretty(g)}
                    <span className="font-mono text-11 font-normal tabular-nums text-faint">{list.length}</span>
                    <span className="h-px flex-1 bg-edge-soft" aria-hidden />
                  </h2>
                  <ul className="grid gap-3 sm:grid-cols-2">
                    {list.map((sp) => (
                      <SpecialistCard key={sp.name} sp={sp} working={busy.has(sp.name)} />
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </>
      )}
    </Page>
  );
}

// ---------------------------------------------------------------- history

function SessionLog({ id, back }: { id: string; back: () => void }) {
  const { data, error, reload } = useLoad<{ text?: string }>(`/api/history/${encodeURIComponent(id)}`);
  return (
    <div>
      <button type="button" onClick={back} className={`mb-3 inline-flex items-center gap-1.5 rounded text-13 text-accent hover:underline ${FOCUS}`}>
        <ArrowLeftIcon size={13} />
        All sessions
      </button>
      <p className="mb-2 font-mono text-11 text-faint">session {id}</p>
      {error && !data ? <LoadError what="This session" error={error} retry={reload} /> : !data ? <Skeleton className="h-64 rounded-panel" /> : data.text?.trim() ? <Fold text={data.text} lines={80} /> : <p className="text-13 text-muted">This session recorded no log.</p>}
    </div>
  );
}

export function HistoryPage() {
  const { data, error, loading, reload } = useLoad<{ sessions: HistorySession[] }>("/api/history?n=40");
  const [open, setOpen] = useState<string | null>(null);
  const sessions = data?.sessions ?? [];
  return (
    <Page
      title="History"
      lead="Past specialist sessions, from the web and the terminal alike. Each keeps the specialist's full log."
      actions={
        !open && (
          <Button size="sm" loading={loading && !!data} onClick={reload}>
            <RefreshIcon size={13} />
            Refresh
          </Button>
        )
      }
    >
      {open ? (
        <SessionLog id={open} back={() => setOpen(null)} />
      ) : error && !data ? (
        <LoadError what="The session history" error={error} retry={reload} />
      ) : !data ? (
        <div className="space-y-2" aria-busy="true" aria-label="Loading sessions">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-[58px] rounded-panel" />
          ))}
        </div>
      ) : sessions.length === 0 ? (
        <div className="rounded-panel border border-dashed border-edge px-4 py-10 text-center">
          <HistoryIcon size={20} className="mx-auto text-faint" />
          <p className="mt-2 text-13 font-medium text-fg">No sessions recorded yet</p>
          <p className="mt-1 text-12 text-muted">A session is saved each time a specialist works a step.</p>
        </div>
      ) : (
        <ul className="divide-y divide-edge-soft overflow-hidden rounded-panel border border-edge bg-panel shadow-hair">
          {sessions.map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => setOpen(s.id)} className={`flex w-full items-center gap-3 px-3.5 py-3 text-left transition-colors hover:bg-hover ${FOCUS}`}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-13 text-fg">{s.task || "Untitled session"}</span>
                  <span className="mt-0.5 flex items-center gap-2 text-11 text-faint">
                    <code className="font-mono">{s.id.slice(0, 8)}</code>
                    {s.duration_s != null && <span className="tabular-nums">{dur(s.duration_s)}</span>}
                    <RelTime ts={s.started_at} />
                  </span>
                </span>
                <StatusChip status={s.outcome ?? "running"} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}

// ---------------------------------------------------------------- changes

export function ChangesPage() {
  const { data, error, loading, reload } = useLoad<{ text?: string }>("/api/changes");
  return (
    <Page
      title="Changes"
      lead="The files the team wrote, the diff, and the result of validating them."
      actions={
        <Button size="sm" loading={loading && !!data} onClick={reload}>
          <RefreshIcon size={13} />
          Refresh
        </Button>
      }
    >
      {error && !data ? (
        <LoadError what="The change list" error={error} retry={reload} />
      ) : !data ? (
        <Skeleton className="h-72 rounded-panel" />
      ) : data.text?.trim() ? (
        <Fold text={data.text} lines={120} />
      ) : (
        <div className="rounded-panel border border-dashed border-edge px-4 py-10 text-center">
          <p className="text-13 font-medium text-fg">Nothing has changed</p>
          <p className="mt-1 text-12 text-muted">Files the team writes show up here with their diff.</p>
        </div>
      )}
    </Page>
  );
}
