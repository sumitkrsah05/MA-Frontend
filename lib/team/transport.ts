/**
 * How the app reaches the Swarn team backend (docs/inte.md §2–§5): JSON over
 * REST plus one read-only websocket. The store talks to a `Transport`, so the
 * same UI runs against the real server (`httpTransport`) or the built-in
 * sample backend (lib/team/demo.ts).
 */

import type { Frame, UploadResult } from "./types";

/**
 * The backend's address. Empty (or "/") means "the address this page was
 * served from": a deployment that puts the app and the backend behind one
 * proxy needs no address baked into the build.
 */
export const API_BASE = (process.env.NEXT_PUBLIC_SWARN_API ?? "http://127.0.0.1:8765").replace(/\/+$/, "");
/** The address in words, for the screens that name it. */
export const API_LABEL = API_BASE || "this site's own address";
/** Read when the socket opens: a same-origin build only knows its host in the browser. */
export const wsUrl = () => (API_BASE || window.location.origin).replace(/^http/i, "ws") + "/ws";

/** `{ "detail": "<sentence>" }` from the server, or status 0 when nothing answered. */
export class TeamApiError extends Error {
  status: number;
  constructor(status: number, detail: string) {
    super(detail);
    this.name = "TeamApiError";
    this.status = status;
  }
}

export type ConnStatus = "connecting" | "live" | "reconnecting";

export interface Transport {
  readonly demo: boolean;
  request<T>(method: string, path: string, body?: unknown): Promise<T>;
  upload(files: File[], batch?: string | null): Promise<UploadResult>;
  /** href for a workspace file (hand-offs, changed files) */
  fileUrl(path: string): string;
  /** the text of a workspace file, for the in-app reader */
  fileText(path: string): Promise<string>;
  /** Opens the frame stream and keeps it open; returns a function that closes it for good. */
  connect(onFrame: (f: Frame) => void, onStatus: (s: ConnStatus) => void): () => void;
}

async function parseError(res: Response): Promise<TeamApiError> {
  let detail = `${res.status} ${res.statusText}`.trim();
  try {
    const body = (await res.json()) as { detail?: unknown; error?: unknown };
    const msg = body?.detail ?? body?.error;
    if (typeof msg === "string") detail = msg;
    else if (msg) detail = JSON.stringify(msg);
  } catch {
    /* not JSON: the status line is all there is */
  }
  return new TeamApiError(res.status, detail);
}

export const httpTransport: Transport = {
  demo: false,

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${API_BASE}${path}`, {
        method,
        cache: "no-store",
        headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new TeamApiError(0, `Nothing answered at ${API_LABEL}.`);
    }
    if (!res.ok) throw await parseError(res);
    if (res.status === 204) return undefined as T;
    return (await res.json().catch(() => null)) as T;
  },

  async upload(files: File[], batch?: string | null): Promise<UploadResult> {
    const form = new FormData();
    for (const f of files) form.append("files", f, f.name);
    let res: Response;
    try {
      res = await fetch(`${API_BASE}/api/upload${batch ? `?batch=${encodeURIComponent(batch)}` : ""}`, { method: "POST", body: form });
    } catch {
      throw new TeamApiError(0, `Nothing answered at ${API_LABEL}.`);
    }
    if (!res.ok) throw await parseError(res);
    return (await res.json()) as UploadResult;
  },

  fileUrl(path: string): string {
    return `${API_BASE}/api/workspace/file?path=${encodeURIComponent(path)}`;
  },

  async fileText(path: string): Promise<string> {
    let res: Response;
    try {
      res = await fetch(`${API_BASE}/api/workspace/file?path=${encodeURIComponent(path)}`, { cache: "no-store" });
    } catch {
      throw new TeamApiError(0, `Nothing answered at ${API_LABEL}.`);
    }
    if (!res.ok) throw await parseError(res);
    return res.text();
  },

  connect(onFrame, onStatus) {
    let ws: WebSocket | null = null;
    let closed = false;
    let retry = 1000; // 1 s doubling to 15 s
    let timer: ReturnType<typeof setTimeout> | undefined;
    let everOpen = false;

    const open = () => {
      if (closed) return;
      onStatus(everOpen ? "reconnecting" : "connecting");
      try {
        ws = new WebSocket(wsUrl());
      } catch {
        timer = setTimeout(open, retry);
        retry = Math.min(retry * 2, 15_000);
        return;
      }
      ws.onopen = () => {
        retry = 1000;
        everOpen = true;
        onStatus("live");
      };
      ws.onmessage = (m) => {
        try {
          onFrame(JSON.parse(m.data as string) as Frame);
        } catch {
          /* a frame that is not JSON carries nothing for us */
        }
      };
      ws.onerror = () => ws?.close();
      ws.onclose = () => {
        if (closed) return;
        onStatus("reconnecting");
        timer = setTimeout(open, retry);
        retry = Math.min(retry * 2, 15_000);
      };
    };
    open();

    return () => {
      closed = true;
      if (timer) clearTimeout(timer);
      ws?.close();
    };
  },
};
