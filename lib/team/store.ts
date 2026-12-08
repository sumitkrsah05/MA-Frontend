"use client";

/**
 * Client state for the Swarn team backend (docs/inte.md §10). Four maps keyed
 * by run id (runs, plans, events, pending), all replaced by what the server
 * sends; nothing here works out run state on its own. One store for the whole
 * app, read through `useTeam(selector)`.
 *
 * Event frames arrive faster than a screen can draw: they are buffered and
 * applied once per animation frame.
 */

import { useSyncExternalStore } from "react";
import { demoTransport } from "./demo";
import { httpTransport, TeamApiError, type ConnStatus, type Transport } from "./transport";
import type {
  AnswerBody,
  AssistantMessage,
  Attachment,
  Card,
  Conversation,
  ConversationSummary,
  EventRow,
  Frame,
  Meta,
  PlanDoc,
  RunDetail,
  RunSummary,
  SendBody,
  Settings,
  SettingsPatch,
  TeamEvent,
  UploadResult,
} from "./types";

export interface Note {
  text: string;
  ts: number;
}

export interface TeamState {
  /** loading: first contact · ready · offline: nothing answered at the API base */
  boot: "loading" | "ready" | "offline";
  bootError: string | null;
  /** true when the built-in sample backend is in use */
  demo: boolean;
  conn: ConnStatus;
  meta: Meta | null;
  settings: Settings | null;
  /** null while the list has not loaded yet */
  conversations: ConversationSummary[] | null;
  convId: string | null;
  conv: Conversation | null;
  convState: "idle" | "loading" | "ready" | "error";
  convError: string | null;
  runs: Record<string, RunSummary>;
  plans: Record<string, PlanDoc>;
  events: Record<string, EventRow[]>;
  pending: Record<string, Card[]>;
  /** system lines for the transcript: catch-ups, notes */
  notes: Record<string, Note[]>;
  /** one-line records of cards the person answered here */
  records: Record<string, Note[]>;
  focusRun: string | null;
  /** the message shown at once on Send, before the server has answered */
  optimistic: { text: string; attachments: Attachment[]; ts: number } | null;
}

const INITIAL: TeamState = {
  boot: "loading",
  bootError: null,
  demo: false,
  conn: "connecting",
  meta: null,
  settings: null,
  conversations: null,
  convId: null,
  conv: null,
  convState: "idle",
  convError: null,
  runs: {},
  plans: {},
  events: {},
  pending: {},
  notes: {},
  records: {},
  focusRun: null,
  optimistic: null,
};

const DEMO_KEY = "swarn:team:demo";

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

class TeamStore {
  private state: TeamState = INITIAL;
  private listeners = new Set<() => void>();
  private transport: Transport = httpTransport;
  private disconnect: (() => void) | null = null;
  private started = false;
  private queue: { runId: string; row: EventRow }[] = [];
  private flushHandle: number | null = null;
  private seen = new Map<string, Set<string>>();

  // ---------------------------------------------------------- subscription

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };
  getState = () => this.state;
  getServerState = () => INITIAL;

  private set(patch: Partial<TeamState> | ((s: TeamState) => Partial<TeamState>)) {
    const next = typeof patch === "function" ? patch(this.state) : patch;
    this.state = { ...this.state, ...next };
    for (const l of this.listeners) l();
  }

  get api(): Transport {
    return this.transport;
  }

  // ------------------------------------------------------------------ boot

  /** First contact: meta, the conversation list, then the socket. Safe to call again. */
  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    let demo = false;
    try {
      demo = process.env.NEXT_PUBLIC_SWARN_DEMO === "1" || window.sessionStorage.getItem(DEMO_KEY) === "1";
    } catch {
      /* storage unavailable */
    }
    if (demo) this.transport = demoTransport();
    await this.load(demo);
  }

  private async load(demo: boolean): Promise<void> {
    this.set({ boot: "loading", bootError: null, demo });
    try {
      const meta = await this.transport.request<Meta>("GET", "/api/meta");
      this.set({ meta, settings: meta.settings, boot: "ready" });
      if (meta.current_run) this.applyRun(meta.current_run);
    } catch (e) {
      this.set({ boot: "offline", bootError: errorText(e) });
      return;
    }
    void this.loadConversations();
    this.disconnect?.();
    this.disconnect = this.transport.connect(this.onFrame, this.onConn);
    // a conversation asked for before the server answered
    if (this.state.convId) void this.openConversation(this.state.convId, true);
  }

  retry = () => {
    void this.load(this.state.demo);
  };

  /** Swap the real backend for the sample one (or back). */
  setDemo = (on: boolean) => {
    try {
      if (on) window.sessionStorage.setItem(DEMO_KEY, "1");
      else window.sessionStorage.removeItem(DEMO_KEY);
    } catch {
      /* storage unavailable: the choice lasts until reload */
    }
    this.disconnect?.();
    this.disconnect = null;
    this.transport = on ? demoTransport() : httpTransport;
    this.seen.clear();
    this.queue = [];
    this.state = { ...INITIAL };
    void this.load(on);
  };

  // --------------------------------------------------------------- frames

  private onConn = (conn: ConnStatus) => {
    const was = this.state.conn;
    this.set({ conn });
    // every (re)connect: refetch what is on screen and fill the gap in the log
    if (conn === "live" && was !== "live") {
      void this.loadConversations();
      if (this.state.convId) void this.openConversation(this.state.convId, true);
    }
  };

  private onFrame = (f: Frame) => {
    switch (f.kind) {
      case "hello":
        if (f.current_run) this.applyRun(f.current_run);
        return;
      case "run":
        this.applyRun(f.run);
        return;
      case "plan":
        this.applyPlan(f.plan);
        return;
      case "event":
        this.queue.push({ runId: f.run_id, row: { event: f.event, text: f.text ?? null } });
        if (this.flushHandle === null) this.flushHandle = requestAnimationFrame(this.flush);
        return;
      case "request":
        this.set((s) => {
          const list = s.pending[f.run_id] ?? [];
          if (list.some((c) => c.id === f.request.id)) return {};
          return { pending: { ...s.pending, [f.run_id]: [...list, f.request] } };
        });
        return;
      case "request.resolved":
        this.set((s) => ({ pending: { ...s.pending, [f.run_id]: (s.pending[f.run_id] ?? []).filter((c) => c.id !== f.request.id) } }));
        if (f.request.via === "timeout") this.addNote(f.run_id, "A card timed out and was declined. Nothing was approved.");
        return;
      case "note":
        this.addNote(f.run_id, f.text);
        return;
    }
  };

  private flush = () => {
    this.flushHandle = null;
    const batch = this.queue;
    this.queue = [];
    if (!batch.length) return;
    const events = { ...this.state.events };
    for (const { runId, row } of batch) this.appendRow(events, runId, row);
    this.set({ events });
  };

  /** Append one row, dropping an event id already held. Mutates `events` (a fresh copy). */
  private appendRow(events: Record<string, EventRow[]>, runId: string, row: EventRow) {
    let seen = this.seen.get(runId);
    if (!seen) this.seen.set(runId, (seen = new Set()));
    const id = row.event.id;
    if (id) {
      if (seen.has(id)) return;
      seen.add(id);
    }
    // copy a run's list the first time this batch touches it
    if (events[runId] === this.state.events[runId]) events[runId] = [...(events[runId] ?? [])];
    events[runId].push(row);
  }

  private applyPlan(doc: PlanDoc | null | undefined) {
    if (!doc || !doc.run_id) return;
    const have = this.state.plans[doc.run_id];
    if (have && have.version >= doc.version) return; // newest wins
    this.set((s) => ({ plans: { ...s.plans, [doc.run_id]: doc } }));
  }

  private applyRun(run: RunSummary) {
    const prev = this.state.runs[run.id];
    this.set((s) => ({
      runs: { ...s.runs, [run.id]: run },
      pending: { ...s.pending, [run.id]: run.pending ?? [] },
      focusRun: s.focusRun ?? (run.conversation_id === s.convId ? run.id : s.focusRun),
    }));
    const ended = !run.is_running && (!prev || prev.is_running);
    if (run.conversation_id === this.state.convId && (ended || !prev)) void this.openConversation(run.conversation_id, true);
    if (ended || !prev) void this.loadConversations();
  }

  private addNote(runId: string, text: string) {
    if (!text) return;
    this.set((s) => ({ notes: { ...s.notes, [runId]: [...(s.notes[runId] ?? []), { text, ts: Date.now() / 1000 }] } }));
  }

  // -------------------------------------------------------- conversations

  loadConversations = async (): Promise<void> => {
    try {
      const d = await this.transport.request<{ conversations: ConversationSummary[]; current_run?: RunSummary | null }>("GET", "/api/conversations");
      this.set({ conversations: d.conversations ?? [] });
      if (d.current_run && !this.state.runs[d.current_run.id]) this.applyRun(d.current_run);
    } catch {
      if (this.state.conversations === null) this.set({ conversations: [] });
    }
  };

  /**
   * Show a conversation (null = the home screen). `quiet` refreshes the one
   * already open without a loading state, as on reconnect or when a run ends.
   */
  openConversation = async (id: string | null, quiet = false): Promise<void> => {
    if (id === null) {
      this.set({ convId: null, conv: null, convState: "idle", convError: null, focusRun: null, optimistic: null });
      return;
    }
    const same = this.state.convId === id && this.state.conv?.id === id;
    if (!quiet || !same) this.set({ convId: id, conv: same ? this.state.conv : null, convState: same ? "ready" : "loading", convError: null, focusRun: same ? this.state.focusRun : null });
    if (this.state.boot !== "ready") return; // start() opens it once the server answers
    let conv: Conversation;
    try {
      conv = await this.transport.request<Conversation>("GET", `/api/conversations/${encodeURIComponent(id)}`);
    } catch (e) {
      if (this.state.convId === id && !same) this.set({ convState: "error", convError: errorText(e) });
      return;
    }
    if (this.state.convId !== id) return; // the person moved on while this loaded
    const live = conv.runs ?? {};
    const lastRun = [...conv.messages].reverse().find((m): m is AssistantMessage => m.role === "assistant")?.run_id ?? null;
    this.set((s) => ({
      conv,
      convState: "ready",
      optimistic: null,
      runs: { ...s.runs, ...live },
      pending: { ...s.pending, ...Object.fromEntries(Object.entries(live).map(([rid, r]) => [rid, r.pending ?? []])) },
      focusRun: s.focusRun && conv.messages.some((m) => m.role === "assistant" && m.run_id === s.focusRun) ? s.focusRun : lastRun,
    }));
    // the runs still in the server's memory: their log from where ours ends, and their plan
    await Promise.all(Object.keys(live).map((rid) => this.catchUp(rid)));
  };

  private async catchUp(runId: string): Promise<void> {
    const have = this.state.events[runId]?.length ?? 0;
    try {
      const d = await this.transport.request<RunDetail>("GET", `/api/runs/${encodeURIComponent(runId)}?since=${have}`);
      this.applyPlan(d.plan_state);
      if (d.events?.length) {
        const events = { ...this.state.events };
        for (const event of d.events as TeamEvent[]) this.appendRow(events, runId, { event, text: null });
        this.set({ events });
      }
    } catch {
      /* a run from before a server restart: the conversation's stored turn is used instead */
    }
  }

  focus = (runId: string | null) => this.set({ focusRun: runId });

  /** Send a message; creates the conversation first when none is open. Returns its id. */
  send = async (body: SendBody): Promise<string> => {
    this.set({ optimistic: { text: body.text, attachments: body.attachments ?? [], ts: Date.now() / 1000 } });
    try {
      let id = this.state.convId;
      if (!id) {
        const c = await this.transport.request<Conversation>("POST", "/api/conversations", {});
        id = c.id;
        this.set({ convId: id, conv: { ...c, messages: c.messages ?? [] }, convState: "ready" });
      }
      const d = await this.transport.request<{ conversation: Conversation; run: RunSummary }>("POST", `/api/conversations/${encodeURIComponent(id)}/messages`, body);
      this.set((s) => ({
        conv: d.conversation,
        convId: d.conversation.id,
        convState: "ready",
        optimistic: null,
        runs: { ...s.runs, [d.run.id]: d.run },
        pending: { ...s.pending, [d.run.id]: d.run.pending ?? [] },
        focusRun: d.run.id,
      }));
      void this.loadConversations();
      return d.conversation.id;
    } catch (e) {
      this.set({ optimistic: null });
      throw e;
    }
  };

  rename = async (id: string, title: string): Promise<void> => {
    await this.transport.request("PATCH", `/api/conversations/${encodeURIComponent(id)}`, { title });
    this.set((s) => ({
      conversations: s.conversations?.map((c) => (c.id === id ? { ...c, title } : c)) ?? null,
      conv: s.conv?.id === id ? { ...s.conv, title } : s.conv,
    }));
  };

  remove = async (id: string): Promise<void> => {
    await this.transport.request("DELETE", `/api/conversations/${encodeURIComponent(id)}`);
    this.set((s) => ({ conversations: s.conversations?.filter((c) => c.id !== id) ?? null }));
  };

  upload = (files: File[], batch?: string | null): Promise<UploadResult> => this.transport.upload(files, batch);

  // ---------------------------------------------------------------- cards

  /** Answer a card. `record` is the one line left in its place. */
  answer = async (runId: string, body: AnswerBody, record: string): Promise<void> => {
    const run = await this.transport.request<RunSummary | null>("POST", `/api/runs/${encodeURIComponent(runId)}/answer`, body);
    this.set((s) => ({
      pending: { ...s.pending, [runId]: (s.pending[runId] ?? []).filter((c) => c.id !== body.request_id) },
      records: { ...s.records, [runId]: [...(s.records[runId] ?? []), { text: record, ts: Date.now() / 1000 }] },
    }));
    if (run && typeof run === "object" && "id" in run && run.id) this.applyRun(run);
    if (body.approve_all) void this.refreshSettings();
  };

  // ------------------------------------------------------------- steering

  steer = async (runId: string, action: "pause" | "resume" | "inject" | "switch" | "cancel", body: Record<string, unknown> = {}): Promise<RunSummary | null> => {
    const run = await this.transport.request<RunSummary | null>("POST", `/api/runs/${encodeURIComponent(runId)}/${action}`, body);
    if (run && run.id) {
      this.applyRun(run);
      if (action === "resume" && run.catch_up) this.addNote(runId, run.catch_up);
    }
    return run;
  };

  cancelAgent = async (runId: string, name: string): Promise<void> => {
    const run = await this.transport.request<RunSummary | null>("POST", `/api/runs/${encodeURIComponent(runId)}/agents/${encodeURIComponent(name)}/cancel`, { reason: "cancelled from the web interface" });
    if (run && run.id) this.applyRun(run);
  };

  // ------------------------------------------------------------- settings

  refreshSettings = async (): Promise<void> => {
    try {
      this.set({ settings: await this.transport.request<Settings>("GET", "/api/settings") });
    } catch {
      /* the stored settings stay on screen */
    }
  };

  saveSettings = async (patch: SettingsPatch): Promise<void> => {
    this.set({ settings: await this.transport.request<Settings>("PUT", "/api/settings", patch) });
  };
}

export const team = new TeamStore();

/** Read a slice of the store. The selector must return a value that is stable while nothing changed. */
export function useTeam<T>(selector: (s: TeamState) => T): T {
  return useSyncExternalStore(
    team.subscribe,
    () => selector(team.getState()),
    () => selector(team.getServerState()),
  );
}

// ------------------------------------------------------------- selectors

/** The plan to draw for a run: the live document, else the one stored with the turn. */
export function planOf(s: TeamState, runId: string, message?: AssistantMessage | null): PlanDoc | null {
  const live = s.plans[runId];
  const stored = message?.plan ?? null;
  if (live && stored) return live.version >= stored.version ? live : stored;
  return live ?? stored;
}

/** The run that is working right now, anywhere (the backend runs one at a time). */
export function workingRunOf(runs: Record<string, RunSummary>): RunSummary | null {
  for (const r of Object.values(runs)) if (r.is_running) return r;
  return null;
}

/** Every card waiting on the person, with its run. */
export function pendingList(pending: Record<string, Card[]>): { runId: string; card: Card }[] {
  const out: { runId: string; card: Card }[] = [];
  for (const [runId, list] of Object.entries(pending)) for (const card of list) out.push({ runId, card });
  return out;
}

export { TeamApiError };
