"use client";

/**
 * The chat screen: conversations · conversation · inspector (docs/inte.md
 * §11). The open conversation is named by `?c=<id>` in the URL, so a reload
 * mid-run comes back to the same plan, log and open card; with no `c` this is
 * the home screen, where the first message starts a conversation.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRightIcon, Aurora, Button, Skeleton, SwarnMark } from "@/components/ui";
import { useToast } from "@/components/toast";
import { errorText, team, useTeam, workingRunOf } from "@/lib/team/store";
import type { AssistantMessage, Card, Message } from "@/lib/team/types";
import { StatusMark } from "./bits";
import { PinnedCards } from "./cards";
import { useChrome } from "./chrome";
import { Composer, SteerBar, type Draft } from "./composer";
import { Inspector } from "./inspector";
import { Sidebar } from "./sidebar";
import { Turn, UserBubble } from "./turn";

const EXAMPLES: { text: string; shows?: string }[] = [
  { text: "Why did revenue fall in Q2, and what should we change about the pricing threshold?", shows: "questions, a 3-step plan, an approval" },
  { text: "Compare three options for our reporting pipeline side by side and recommend one", shows: "a parallel plan in two rounds" },
  { text: "Have the team debate which churn model to ship and decide", shows: "a conversation between specialists" },
  { text: "Build the best churn model you can from the attached data and explain its main drivers", shows: "a step that fails after a retry" },
];

const NO_CARDS: Card[] = [];

// ------------------------------------------------------------------ home

function Home({ draft, setDraft, onSent }: { draft: Draft; setDraft: (t: string, focus?: boolean) => void; onSent: (id: string) => void }) {
  const router = useRouter();
  const demo = useTeam((s) => s.demo);
  const runs = useTeam((s) => s.runs);
  const conversations = useTeam((s) => s.conversations);
  const optimistic = useTeam((s) => s.optimistic);
  const working = workingRunOf(runs);
  const where = working ? conversations?.find((c) => c.id === working.conversation_id) : null;
  return (
    <div className="graph-paper relative flex h-full flex-col items-center overflow-y-auto px-4">
      <Aurora />
      <div className="relative my-auto w-full max-w-[720px] py-10">
        <div className="stagger">
          <div className="reveal-up flex flex-col items-center text-center">
            <span className="hero-mark text-accent">
              <SwarnMark size={36} />
            </span>
            <h1 className="mt-4 text-[26px] font-semibold leading-tight tracking-[-0.01em] text-fg">What should the team work on?</h1>
            <p className="mt-2 max-w-[52ch] text-14 leading-[21px] text-muted">The lead reads your request, plans it, and hands the steps to specialists. You see every step, and anything that runs code or writes a file waits for your approval.</p>
          </div>

          {working && (
            <div className="reveal-up mt-6 flex items-center gap-3 rounded-panel border border-accent/35 bg-accent-tint px-3.5 py-2.5">
              <StatusMark status={(working.pending ?? []).length ? "awaiting" : "running"} size={16} />
              <span className="min-w-0 flex-1 text-13 text-fg">
                {(working.pending ?? []).length ? "A run is waiting for you" : "The team is working"} in <strong className="font-semibold">{where?.title ?? "another conversation"}</strong>. It takes one run at a time.
              </span>
              <Button size="sm" variant="primary" onClick={() => router.push(`/?c=${encodeURIComponent(working.conversation_id)}`)}>
                Open it
                <ArrowRightIcon size={13} />
              </Button>
            </div>
          )}

          <div className="reveal-up mt-6">
            {optimistic && (
              <div className="mb-3">
                <UserBubble text={optimistic.text} attachments={optimistic.attachments} sending />
              </div>
            )}
            <Composer draft={draft} onDraft={(t) => setDraft(t)} onSent={onSent} autoFocus large />
          </div>

          <div className="reveal-up mt-5">
            <div className="mb-2 text-11 font-medium text-faint">{demo ? "Try one (each shows a different kind of run)" : "Or start from an example"}</div>
            <div className="grid gap-2 sm:grid-cols-2">
              {EXAMPLES.map((ex) => (
                <button
                  key={ex.text}
                  type="button"
                  onClick={() => setDraft(ex.text, true)}
                  className="group press rounded-panel border border-edge bg-panel px-3 py-2.5 text-left shadow-hair transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-px hover:border-accent/40 hover:shadow-lift focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
                >
                  <span className="block text-13 leading-[19px] text-fg">{ex.text}</span>
                  {demo && ex.shows && <span className="mt-1 block text-11 text-faint">Shows {ex.shows}</span>}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------- conversation

function ConversationSkeleton() {
  return (
    <div className="mx-auto w-full max-w-[820px] space-y-5 px-4 py-6" aria-busy="true" aria-label="Loading the conversation">
      <div className="ml-auto w-2/5">
        <Skeleton className="h-10 rounded-composer" />
      </div>
      <div className="space-y-3 rounded-canvas border border-edge-soft bg-panel p-4">
        <div className="w-1/4">
          <Skeleton className="h-4" />
        </div>
        <Skeleton className="h-16 rounded-panel" />
        <Skeleton className="h-3.5" />
        <Skeleton className="h-3.5" />
        <div className="w-2/3">
          <Skeleton className="h-3.5" />
        </div>
      </div>
    </div>
  );
}

function Thread({ draft, setDraft, onSent }: { draft: Draft; setDraft: (t: string, focus?: boolean) => void; onSent: (id: string) => void }) {
  const toast = useToast();
  const { openInspector } = useChrome();
  const conv = useTeam((s) => s.conv);
  const convState = useTeam((s) => s.convState);
  const convError = useTeam((s) => s.convError);
  const convId = useTeam((s) => s.convId);
  const runs = useTeam((s) => s.runs);
  const pending = useTeam((s) => s.pending);
  const optimistic = useTeam((s) => s.optimistic);
  const scroller = useRef<HTMLDivElement | null>(null);
  const stick = useRef(true);

  const messages: Message[] = useMemo(() => conv?.messages ?? [], [conv]);
  const lastAssistant = [...messages].reverse().find((m): m is AssistantMessage => m.role === "assistant");
  const run = lastAssistant ? runs[lastAssistant.run_id] : undefined;
  const live = !!run?.is_running;
  const cards = (lastAssistant && pending[lastAssistant.run_id]) || NO_CARDS;
  const pinned = useMemo(() => messages.filter((m): m is AssistantMessage => m.role === "assistant").flatMap((m) => (pending[m.run_id] ?? []).map((card) => ({ runId: m.run_id, card }))), [messages, pending]);

  // stay at the bottom while the person is there; never yank them back when they scrolled up
  const onScroll = () => {
    const el = scroller.current;
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  };
  useLayoutEffect(() => {
    stick.current = true;
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [convId, convState]);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight;
    });
    for (const child of Array.from(el.children)) ro.observe(child);
    return () => ro.disconnect();
  }, [convId, convState]);

  const resend = useCallback(
    (text: string) => {
      team.send({ text }).then(onSent, (e: unknown) => toast("error", errorText(e)));
    },
    [onSent, toast],
  );
  const inspect = useCallback(
    (runId: string, tab?: string) => {
      team.focus(runId);
      openInspector(tab);
    },
    [openInspector],
  );

  if (convState === "error") {
    return (
      <div className="flex h-full items-center justify-center px-6">
        <div className="max-w-sm text-center">
          <p className="text-14 font-semibold text-fg">This conversation could not be opened</p>
          <p className="mt-1 text-13 text-muted">{convError}</p>
          <div className="mt-4 flex justify-center gap-2">
            <Button variant="primary" onClick={() => convId && void team.openConversation(convId)}>
              Try again
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div ref={scroller} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto">
        {convState === "loading" || !conv ? (
          <ConversationSkeleton />
        ) : (
          <div className="mx-auto w-full max-w-[820px] space-y-5 px-4 py-6">
            {messages.length === 0 && !optimistic && <p className="py-10 text-center text-13 text-muted">This conversation is empty. Send the team its first message.</p>}
            {messages.map((m, i) => {
              if (m.role === "user") return <UserBubble key={m.id} text={m.text} attachments={m.attachments} ts={m.ts} />;
              const prev = messages[i - 1];
              const ask = prev && prev.role === "user" ? prev.text : null;
              const last = m === lastAssistant;
              return <Turn key={m.id} m={m} onInspect={inspect} onRetry={last && ask && !live ? () => resend(ask) : undefined} onEdit={last && ask ? () => setDraft(ask, true) : undefined} />;
            })}
            {optimistic && <UserBubble text={optimistic.text} attachments={optimistic.attachments} sending />}
          </div>
        )}
      </div>
      <div className="shrink-0 border-t border-edge-soft bg-bg/85 px-4 pb-4 pt-3 backdrop-blur">
        <div className="mx-auto w-full max-w-[820px] space-y-2">
          <PinnedCards items={pinned} />
          {run && live && <SteerBar run={run} pending={cards} />}
          <Composer draft={draft} onDraft={(t) => setDraft(t)} onSent={onSent} />
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- screen

export function ChatScreen() {
  const router = useRouter();
  const params = useSearchParams();
  const id = params.get("c");
  const { sidebar, inspector, closeSidebar, closeInspector } = useChrome();
  const [draft, setDraftState] = useState<Draft>({ text: "", focus: 0 });
  const setDraft = useCallback((text: string, focus?: boolean) => setDraftState((d) => ({ text, focus: focus ? d.focus + 1 : d.focus })), []);

  // the URL names the conversation; the store follows it
  useEffect(() => {
    void team.openConversation(id);
  }, [id]);

  const onSent = useCallback(
    (convId: string) => {
      if (convId !== id) router.replace(`/?c=${encodeURIComponent(convId)}`);
    },
    [id, router],
  );

  // Esc collapses the side panels (unless a field or a dialog has the key)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.closest("input, textarea, select, [role=dialog], [role=menu]") || t.isContentEditable)) return;
      closeInspector();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closeInspector]);

  // the inspector belongs to a run: the home screen has none
  const showInspector = inspector && !!id;

  return (
    <div className="relative flex h-full overflow-hidden">
      {/* sidebar: a column on wide screens, an overlay below the nav breakpoint */}
      {sidebar && <div className="absolute inset-0 z-20 bg-black/30 nav:hidden" onClick={closeSidebar} aria-hidden />}
      <div className={`z-30 h-full w-[264px] shrink-0 border-r border-edge transition-[margin] duration-200 ease-out motion-reduce:transition-none max-nav:absolute max-nav:left-0 max-nav:shadow-pop ${sidebar ? "" : "-ml-[264px]"}`} inert={!sidebar}>
        <Sidebar onNavigate={() => window.matchMedia("(max-width: 899px)").matches && closeSidebar()} />
      </div>

      <section aria-label="Conversation" className="min-w-0 flex-1">
        {id ? <Thread draft={draft} setDraft={setDraft} onSent={onSent} /> : <Home draft={draft} setDraft={setDraft} onSent={onSent} />}
      </section>

      {showInspector && <div className="absolute inset-0 z-20 bg-black/30 min-[1200px]:hidden" onClick={closeInspector} aria-hidden />}
      <div className={`z-30 h-full w-[min(400px,92vw)] shrink-0 border-l border-edge transition-[margin] duration-200 ease-out motion-reduce:transition-none max-[1199px]:absolute max-[1199px]:right-0 max-[1199px]:shadow-pop ${showInspector ? "" : "-mr-[min(400px,92vw)]"}`} inert={!showInspector}>
        <Inspector onClose={closeInspector} />
      </div>
    </div>
  );
}
