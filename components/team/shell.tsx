"use client";

/**
 * Application chrome for the team UI: first contact with the backend, the app
 * bar, the auto-approve banner, the tab title that calls for attention while
 * a card waits, and the designed states for "still connecting" and "nothing
 * answered" (docs/inte.md §7, §10, §11).
 */

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { AlertIcon, Button, CopyButton, FOCUS, IconButton, LayersIcon, MenuIcon, SettingsIcon, Skeleton, SwarnMark } from "@/components/ui";
import { ThemeToggle } from "@/components/theme-toggle";
import { useToast } from "@/components/toast";
import { errorText, pendingList, team, useTeam, workingRunOf } from "@/lib/team/store";
import { API_LABEL } from "@/lib/team/transport";
import { cardNeed } from "./cards";
import { ChromeProvider, useChrome } from "./chrome";
import { FileReaderProvider } from "./file-reader";
import { SettingsDialog } from "./settings";

const NAV = [
  { href: "/", label: "Chat" },
  { href: "/team", label: "Team" },
  { href: "/history", label: "History" },
  { href: "/changes", label: "Changes" },
];

const BASE_TITLE = "swarn";

/** "● swarn — needs your approval" until every card is answered. */
function useAttentionTitle() {
  const pending = useTeam((s) => s.pending);
  const first = useMemo(() => pendingList(pending)[0]?.card, [pending]);
  useEffect(() => {
    if (!first) return;
    const prev = document.title;
    document.title = `● ${BASE_TITLE} — ${cardNeed(first)}`;
    return () => {
      document.title = prev.startsWith("●") ? BASE_TITLE : prev;
    };
  }, [first]);
}

function ConnDot() {
  const conn = useTeam((s) => s.conn);
  const demo = useTeam((s) => s.demo);
  const label = demo ? "sample data" : conn === "live" ? "live" : conn === "connecting" ? "connecting…" : "reconnecting…";
  const dot = demo ? "bg-ask" : conn === "live" ? "bg-ok" : "bg-warn";
  return (
    <span className="inline-flex items-center gap-1.5 font-mono text-11 text-muted" role="status" aria-label={`Connection: ${label}`} title={demo ? "The built-in sample backend is answering. No model is called." : conn === "live" ? `Connected to ${API_LABEL}` : `The live feed dropped; reconnecting to ${API_LABEL}`}>
      <span className="relative flex h-2 w-2" aria-hidden>
        {conn === "live" && !demo && <span className="absolute inset-0 rounded-full bg-ok animate-ping-soft motion-reduce:animate-none" />}
        <span className={`relative h-2 w-2 rounded-full ${dot}`} />
      </span>
      <span className="hidden lg:inline">{label}</span>
    </span>
  );
}

function AppBar({ onSettings }: { onSettings: () => void }) {
  const pathname = usePathname();
  const { toggleSidebar, toggleInspector, sidebar, inspector } = useChrome();
  const model = useTeam((s) => s.settings?.model);
  const title = useTeam((s) => (s.convId ? s.conv?.title : null));
  const convOpen = useTeam((s) => !!s.convId);
  const runs = useTeam((s) => s.runs);
  const busy = !!workingRunOf(runs);
  const chat = pathname === "/";
  return (
    <header className="relative flex h-11 shrink-0 items-center gap-1 border-b border-edge bg-panel pl-1 pr-2" role="banner">
      {busy && <span className="busy-bar" aria-hidden />}
      {chat && (
        <IconButton label={sidebar ? "Hide conversations" : "Show conversations"} onClick={toggleSidebar} aria-expanded={sidebar}>
          <MenuIcon size={16} />
        </IconButton>
      )}
      <Link href="/" className={`group flex h-10 items-center gap-2 rounded-md px-1.5 text-accent ${FOCUS}`} aria-label="swarn home">
        <SwarnMark size={20} className="transition-transform duration-300 group-hover:-rotate-12" />
        <span className="wordmark hidden text-16 text-fg sm:inline">swarn</span>
      </Link>
      <nav aria-label="Main navigation" className="ml-1 flex min-w-0 items-center overflow-x-auto">
        {NAV.map((n) => {
          const selected = n.href === "/" ? chat : pathname.startsWith(n.href);
          return (
            <Link key={n.href} href={n.href} aria-current={selected ? "page" : undefined} className={`nav-link flex h-8 shrink-0 items-center rounded-md px-2 text-13 transition-colors sm:px-2.5 ${selected ? "text-fg" : "text-muted hover:bg-hover hover:text-fg"} ${FOCUS}`}>
              {n.label}
            </Link>
          );
        })}
      </nav>
      <div className="flex min-w-0 flex-1 items-center justify-center px-2">{chat && title && <h1 className="hidden truncate text-13 font-medium text-fg sm:block">{title}</h1>}</div>
      <div className="flex shrink-0 items-center gap-3 pr-1">
        {model && (
          <span className="hidden max-w-[14rem] truncate font-mono text-11 text-muted md:inline" title={`model: ${model}`}>
            {model}
          </span>
        )}
        <ConnDot />
      </div>
      <ThemeToggle />
      <IconButton label="Settings" onClick={onSettings}>
        <SettingsIcon size={15} />
      </IconButton>
      {chat && convOpen && (
        <IconButton label={inspector ? "Hide the inspector" : "Show the inspector"} onClick={toggleInspector} aria-expanded={inspector} active={inspector}>
          <LayersIcon size={15} />
        </IconButton>
      )}
    </header>
  );
}

/** Safety is visible: a banner for as long as approvals are being skipped. */
function AutoApproveBanner() {
  const yolo = useTeam((s) => s.settings?.yolo ?? false);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!yolo) return null;
  return (
    <div className="flex shrink-0 items-center gap-2.5 border-b border-err/40 bg-err-tint px-4 py-1.5 text-12 text-fg" role="status">
      <AlertIcon size={14} className="shrink-0 text-err" />
      <span className="min-w-0 flex-1">
        <strong className="font-semibold text-err">Auto-approve is on.</strong> Every approval card is skipped, high-risk ones included: code runs and files are written without asking.
      </span>
      <Button
        size="sm"
        loading={busy}
        onClick={() => {
          setBusy(true);
          team
            .saveSettings({ yolo: false })
            .catch((e) => toast("error", errorText(e)))
            .finally(() => setBusy(false));
        }}
      >
        Turn off
      </Button>
    </div>
  );
}

function DemoBanner() {
  const demo = useTeam((s) => s.demo);
  if (!demo) return null;
  return (
    <div className="flex shrink-0 items-center gap-2.5 border-b border-ask/40 bg-ask-tint px-4 py-1.5 text-12 text-fg" role="status">
      <span className="min-w-0 flex-1">
        <strong className="font-semibold">Sample data.</strong> A built-in backend is answering with scripted runs. No model is called and nothing is saved.
      </span>
      <Button size="sm" onClick={() => team.setDemo(false)}>
        Connect to the backend
      </Button>
    </div>
  );
}

function Connecting() {
  return (
    <div className="flex h-full" aria-busy="true" aria-label="Connecting to the backend">
      <div className="hidden w-[264px] shrink-0 space-y-3 border-r border-edge bg-panel p-4 nav:block">
        <Skeleton className="h-9 rounded-md" />
        {[80, 64, 72, 56].map((w) => (
          <div key={w} style={{ width: `${w}%` }}>
            <Skeleton className="h-3.5" />
          </div>
        ))}
      </div>
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6">
        <div className="w-full max-w-[560px] space-y-3">
          <div className="mx-auto w-1/2">
            <Skeleton className="h-6" />
          </div>
          <Skeleton className="h-24 rounded-composer" />
        </div>
        <p className="text-12 text-muted" role="status">
          Connecting to the backend…
        </p>
      </div>
    </div>
  );
}

function Offline() {
  const error = useTeam((s) => s.bootError);
  const command = "swarn web --no-open";
  return (
    <div className="graph-paper flex h-full items-center justify-center overflow-y-auto px-6 py-10">
      <div className="w-full max-w-[520px] rounded-canvas border border-edge bg-panel p-6 shadow-card animate-card-in motion-reduce:animate-none">
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-warn-tint text-warn">
          <AlertIcon size={18} />
        </span>
        <h1 className="mt-3 text-18 font-semibold text-fg">The backend is not answering</h1>
        <p className="mt-1.5 text-13 leading-[19px] text-muted">
          Nothing responded at <code className="rounded-chip bg-raised px-1 py-0.5 font-mono text-12 text-fg">{API_LABEL}</code>. The team runs on your machine, so it has to be started first.
        </p>
        <div className="mt-4">
          <div className="mb-1 text-10 font-semibold uppercase tracking-wide text-faint">Start it</div>
          <div className="flex items-center justify-between gap-2 rounded-panel border border-edge bg-code-bg px-3 py-2">
            <code className="font-mono text-12 text-fg">{command}</code>
            <CopyButton text={command} />
          </div>
          <p className="mt-2 text-12 leading-[17px] text-muted">
            A different address? Set <code className="font-mono text-11">NEXT_PUBLIC_SWARN_API</code> and restart this app. The backend only accepts browsers from the origins in <code className="font-mono text-11">SWARN_CORS_ORIGINS</code> (by default <code className="font-mono text-11">localhost:3000</code>).
          </p>
        </div>
        {error && <p className="mt-3 rounded-chip bg-raised px-2 py-1.5 font-mono text-11 text-muted">{error}</p>}
        <div className="mt-5 flex flex-wrap gap-2">
          <Button variant="primary" onClick={team.retry}>
            Try again
          </Button>
          <Button onClick={() => team.setDemo(true)}>Explore with sample data</Button>
        </div>
      </div>
    </div>
  );
}

function Frame({ children }: { children: ReactNode }) {
  const boot = useTeam((s) => s.boot);
  const pathname = usePathname();
  const params = useSearchParams();
  const [settings, setSettings] = useState(false);
  useAttentionTitle();

  useEffect(() => {
    void team.start();
  }, []);

  return (
    <div className="flex h-screen flex-col overflow-hidden">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <AppBar onSettings={() => setSettings(true)} />
      <DemoBanner />
      <AutoApproveBanner />
      <main id="main" className="relative min-h-0 flex-1">
        {boot === "loading" ? (
          <Connecting />
        ) : boot === "offline" ? (
          <Offline />
        ) : (
          <div key={pathname + (pathname === "/" ? "" : params.toString())} className="h-full animate-page-in motion-reduce:animate-none">
            {children}
          </div>
        )}
      </main>
      <SettingsDialog open={settings} onClose={() => setSettings(false)} />
    </div>
  );
}

export function TeamShell({ children }: { children: ReactNode }) {
  return (
    <ChromeProvider>
      <FileReaderProvider>
        <Frame>{children}</Frame>
      </FileReaderProvider>
    </ChromeProvider>
  );
}
