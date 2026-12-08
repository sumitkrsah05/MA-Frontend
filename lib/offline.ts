/**
 * Backend-free mode. With no API base configured (NEXT_PUBLIC_SWARN_API /
 * NEXT_PUBLIC_API_URL unset) the app never opens a connection: lib/api.ts
 * hands every request to `offlineRequest`, which answers from the demo data
 * in this file, the upload and the websocket are skipped, and file URLs become
 * `data:` URLs. Everything here is canned sample data: no agent runs.
 *
 * State (created jobs, workspaces) lives in memory and is gone on reload.
 * Set NEXT_PUBLIC_SWARN_API to talk to a real backend again.
 */

import type {
  AuthUser,
  ColumnKind,
  ColumnStats,
  DatasetColumn,
  DatasetInfo,
  JobDetail,
  JobEvent,
  JobResult,
  JobStatus,
  JobSummary,
  Method,
  RowFilter,
  RowsResponse,
  ServerWorkspace,
  SessionDetail,
  SessionSummary,
  UploadResult,
  WorkspaceEntry,
} from "./api";
import type * as E from "@/api/types";
import traceFixture from "@/test/fixtures/trace-ab2bb1db.json";

export const OFFLINE =
  process.env.NODE_ENV !== "test" && !process.env.NEXT_PUBLIC_SWARN_API && !process.env.NEXT_PUBLIC_API_URL;

const NOTE = "*Offline demo: this is canned sample data, no agent ran.*";
const T0 = Math.floor(Date.now() / 1000);
const ago = (s: number) => T0 - s;

// ------------------------------------------------------------------- auth

const USER: AuthUser = {
  id: "offline-user",
  email: "demo@example.com",
  display_name: "Offline demo",
  avatar_url: null,
  role: "admin",
};

// --------------------------------------------------------------- sessions

const TRACE = traceFixture as unknown as SessionDetail;

const SESSIONS: SessionSummary[] = [
  {
    id: TRACE.id,
    task: TRACE.task,
    model: TRACE.model,
    outcome: TRACE.outcome,
    duration_s: TRACE.duration_s,
    tool_calls: Object.values(TRACE.tool_counts).reduce((a, b) => a + b, 0),
    corrections: TRACE.corrections,
    started_at: ago(3600),
  },
  {
    id: "offline-session-2",
    task: "Which region has the highest churn, and what drives it?",
    model: TRACE.model,
    outcome: "complete",
    duration_s: 41.2,
    tool_calls: 7,
    corrections: 1,
    started_at: ago(86_400),
  },
  {
    id: "offline-session-3",
    task: "Forecast next quarter's MRR per product line",
    model: TRACE.model,
    outcome: "error",
    duration_s: 12.9,
    tool_calls: 3,
    corrections: 2,
    started_at: ago(2 * 86_400),
  },
];

function sessionDetail(id: string): SessionDetail {
  const row = SESSIONS.find((s) => s.id === id);
  return { ...TRACE, id, task: row?.task ?? TRACE.task, outcome: row?.outcome ?? TRACE.outcome };
}

// ------------------------------------------------------------------- data

const COLS: DatasetColumn[] = [
  { name: "Product_Line", dtype: "str", kind: "string" },
  { name: "Region", dtype: "str", kind: "string" },
  { name: "Active_Users", dtype: "int64", kind: "number" },
  { name: "Monthly_Recurring_Revenue_USD", dtype: "int64", kind: "number" },
  { name: "Churn_Rate_Pct", dtype: "float64", kind: "number" },
  { name: "Customer_Support_Tickets", dtype: "int64", kind: "number" },
  { name: "Avg_Resolution_Time_Hours", dtype: "float64", kind: "number" },
];

const ROWS: unknown[][] = [
  ["Enterprise Suite", "North America", 12500, 450000, 1.2, 140, 2.4],
  ["Enterprise Suite", "Europe", 8200, 295000, 1.5, 110, 3.1],
  ["Enterprise Suite", "Asia-Pacific", 4100, 148000, 2.8, 210, 8.5],
  ["Pro Plan", "North America", 45000, 315000, 3.4, 620, 4.2],
  ["Pro Plan", "Europe", 31000, 217000, 3.8, 580, 4.8],
  ["Pro Plan", "Asia-Pacific", 18500, 129500, 6.2, 940, 12.1],
  ["Starter Tier", "North America", 89000, 178000, 5.1, 1200, 6.5],
  ["Starter Tier", "Europe", 62000, 124000, 5.8, 980, 7.0],
  ["Starter Tier", "Asia-Pacific", 34000, 68000, 9.4, 1450, 14.3],
];

const BY_PRODUCT_COLS: DatasetColumn[] = [
  { name: "Product_Line", dtype: "str", kind: "string" },
  { name: "Total_MRR_USD", dtype: "int64", kind: "number" },
  { name: "Avg_Churn_Rate_Pct", dtype: "float64", kind: "number" },
];

const BY_PRODUCT_ROWS: unknown[][] = [
  ["Enterprise Suite", 893000, 1.83],
  ["Pro Plan", 661500, 4.47],
  ["Starter Tier", 370000, 6.77],
];

interface Table {
  info: DatasetInfo;
  rows: unknown[][];
}

const TABLES: Table[] = [
  {
    info: {
      name: "saas_metrics",
      rows: ROWS.length,
      cols: COLS.length,
      columns: COLS,
      parents: [],
      tool: "load_csv",
      session_id: TRACE.id,
      step: 2,
      created_at: ago(3600),
      derived_columns: [],
    },
    rows: ROWS,
  },
  {
    info: {
      name: "saas_metrics_by_product",
      rows: BY_PRODUCT_ROWS.length,
      cols: BY_PRODUCT_COLS.length,
      columns: BY_PRODUCT_COLS,
      parents: ["saas_metrics"],
      tool: "aggregate",
      session_id: TRACE.id,
      step: 9,
      created_at: ago(3500),
      derived_columns: ["Total_MRR_USD", "Avg_Churn_Rate_Pct"],
    },
    rows: BY_PRODUCT_ROWS,
  },
];

function toCsv(t: Table): string {
  const cell = (v: unknown) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [t.info.columns.map((c) => c.name), ...t.rows].map((r) => r.map(cell).join(",")).join("\n") + "\n";
}

function matches(t: Table, row: unknown[], f: RowFilter): boolean {
  const i = t.info.columns.findIndex((c) => c.name === f.column);
  if (i < 0) return true;
  const v = row[i];
  if (f.op === "contains") return String(v ?? "").toLowerCase().includes((f.text ?? "").toLowerCase());
  if (f.op === "in") return (f.values ?? []).some((x) => String(x) === String(v));
  if (f.min != null && (v as number | string) < f.min) return false;
  if (f.max != null && (v as number | string) > f.max) return false;
  return true;
}

function tableRows(t: Table, p: URLSearchParams): RowsResponse {
  let rows = t.rows;
  const q = (p.get("q") ?? "").toLowerCase();
  if (q) rows = rows.filter((r) => r.some((v) => String(v ?? "").toLowerCase().includes(q)));
  let filters: RowFilter[] = [];
  try {
    filters = JSON.parse(p.get("filters") ?? "[]") as RowFilter[];
  } catch {
    /* ignore a malformed filter list */
  }
  for (const f of filters) rows = rows.filter((r) => matches(t, r, f));
  const sort = p.get("sort");
  const si = sort ? t.info.columns.findIndex((c) => c.name === sort) : -1;
  if (si >= 0) {
    const dir = p.get("desc") === "true" ? -1 : 1;
    rows = [...rows].sort((a, b) => {
      const x = a[si] as number | string;
      const y = b[si] as number | string;
      return (x < y ? -1 : x > y ? 1 : 0) * dir;
    });
  }
  const offset = Number(p.get("offset") ?? 0) || 0;
  const limit = Number(p.get("limit") ?? 500) || 500;
  return { name: t.info.name, total: rows.length, offset, limit, columns: t.info.columns, rows: rows.slice(offset, offset + limit) };
}

function columnStats(t: Table, column: string): ColumnStats | null {
  const i = t.info.columns.findIndex((c) => c.name === column);
  if (i < 0) return null;
  const kind: ColumnKind = t.info.columns[i].kind;
  const values = t.rows.map((r) => r[i]);
  const present = values.filter((v) => v != null && v !== "");
  const counts = new Map<unknown, number>();
  for (const v of present) counts.set(v, (counts.get(v) ?? 0) + 1);
  const top = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([value, count]) => ({ value, count }));
  const stats: ColumnStats = { rows: values.length, distinct: counts.size, blanks: values.length - present.length, kind, top };
  if (kind === "number" && present.length) {
    const nums = present as number[];
    stats.min = Math.min(...nums);
    stats.max = Math.max(...nums);
    stats.mean = nums.reduce((a, b) => a + b, 0) / nums.length;
  }
  return stats;
}

// ------------------------------------------------------------------ files

const CSV_PATH = "uploads/1787568592/saas_product_metrics_q3.csv";
const CHARTS = ["plots/saas_metrics__Active_Users_distribution.png", "plots/saas_metrics__correlations.png"];

const REPORT_MD = `# SaaS product metrics, Q3

${NOTE}

## Key figures

| Product line | Total MRR (USD) | Average churn (%) |
| --- | ---: | ---: |
| Enterprise Suite | 893,000 | 1.83 |
| Pro Plan | 661,500 | 4.47 |
| Starter Tier | 370,000 | 6.77 |

## Key takeaways

1. **Revenue concentration.** Enterprise Suite brings in 46% of total MRR from the fewest users.
2. **Churn rises as price falls.** Starter Tier churns at more than three times the Enterprise rate.
3. **Asia-Pacific lags.** It has the highest churn and the slowest ticket resolution in every product line.

## Limitations

The dataset has 9 rows, so no statistical test here has real power.
`;

const PLAYBOOK_MD = `# Playbook

${NOTE}

- Validate a dataset before using it downstream.
- Never average a group with fewer than 5 rows.
- State the sample size next to every figure in a report.
- Prefer a ranked table over a chart when there are fewer than 10 values.
`;

function htmlPage(title: string, body: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>body{font:15px/1.6 system-ui,sans-serif;max-width:720px;margin:40px auto;padding:0 20px;color:#1c1d21}table{border-collapse:collapse}td,th{border:1px solid #d8d9dd;padding:6px 10px;text-align:left}</style></head><body>${body}</body></html>`;
}

const REPORT_HTML = htmlPage(
  "SaaS product metrics, Q3",
  `<h1>SaaS product metrics, Q3</h1><p><em>Offline demo: this is canned sample data, no agent ran.</em></p><table><tr><th>Product line</th><th>Total MRR (USD)</th><th>Average churn (%)</th></tr><tr><td>Enterprise Suite</td><td>893,000</td><td>1.83</td></tr><tr><td>Pro Plan</td><td>661,500</td><td>4.47</td></tr><tr><td>Starter Tier</td><td>370,000</td><td>6.77</td></tr></table><p>Enterprise Suite brings in 46% of total MRR; churn rises as price falls; Asia-Pacific lags in every product line.</p>`,
);

const VEGA_SPEC = {
  $schema: "https://vega.github.io/schema/vega-lite/v6.json",
  description: "Active users by product line and region (offline demo)",
  data: { values: ROWS.map((r) => ({ Product_Line: r[0], Region: r[1], Active_Users: r[2] })) },
  mark: "bar",
  encoding: {
    x: { field: "Product_Line", type: "nominal", title: "Product line" },
    y: { field: "Active_Users", type: "quantitative", title: "Active users" },
    color: { field: "Region", type: "nominal" },
    xOffset: { field: "Region" },
  },
};

const FILES: Record<string, () => string> = {
  "saas_metrics_report.md": () => REPORT_MD,
  "saas_metrics_report.html": () => REPORT_HTML,
  [CSV_PATH]: () => toCsv(TABLES[0]),
  [CHARTS[0]]: () => "",
  [CHARTS[1]]: () => "",
  "plots/saas_metrics__Active_Users_distribution.vl.json": () => JSON.stringify(VEGA_SPEC, null, 2),
};

function listDir(path: string): WorkspaceEntry[] {
  const prefix = path.replace(/^\/+|\/+$/g, "");
  const seen = new Map<string, WorkspaceEntry>();
  for (const [file, text] of Object.entries(FILES)) {
    if (prefix && !file.startsWith(prefix + "/")) continue;
    const rest = prefix ? file.slice(prefix.length + 1) : file;
    const [head, ...tail] = rest.split("/");
    if (tail.length) seen.set(head, { name: head, is_dir: true, size: null });
    else seen.set(head, { name: head, is_dir: false, size: text().length || 18_432 });
  }
  return [...seen.values()].sort((a, b) => Number(b.is_dir) - Number(a.is_dir) || a.name.localeCompare(b.name));
}

function fileText(path: string): string {
  const clean = path.replace(/^\/+/, "");
  const known = FILES[clean];
  if (known) return known();
  if (clean.endsWith(".vl.json")) return JSON.stringify(VEGA_SPEC, null, 2);
  if (clean.endsWith(".html")) return REPORT_HTML;
  if (clean.endsWith(".md")) return REPORT_MD;
  if (clean.endsWith(".csv")) return toCsv(TABLES[0]);
  if (clean.endsWith(".json")) return "{}";
  return `(offline demo) ${clean}\n`;
}

const MIME: Record<string, string> = {
  html: "text/html",
  md: "text/markdown",
  csv: "text/csv",
  json: "application/json",
  yaml: "text/yaml",
};

function dataUrl(mime: string, text: string): string {
  return `data:${mime};charset=utf-8,${encodeURIComponent(text)}`;
}

/** A stand-in for a chart image: a labelled placeholder. */
function placeholderImage(path: string): string {
  const label = (path.split("/").pop() ?? path).replace(/[<&>]/g, "");
  const bars = [70, 120, 95, 160, 130, 60]
    .map((h, i) => `<rect x="${70 + i * 80}" y="${250 - h}" width="52" height="${h}" rx="3" fill="#8b93a7" opacity="${0.45 + i * 0.08}"/>`)
    .join("");
  return dataUrl(
    "image/svg+xml",
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="340" viewBox="0 0 640 340"><rect width="640" height="340" fill="#f4f5f7"/><line x1="50" y1="250" x2="590" y2="250" stroke="#b9bdc9"/>${bars}<text x="320" y="290" text-anchor="middle" font-family="sans-serif" font-size="14" fill="#4b5060">${label}</text><text x="320" y="312" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#8b93a7">placeholder: no backend connected</text></svg>`,
  );
}

/** What <a href> / <img src> / <iframe src> point at instead of the API. */
export function offlineFileUrl(path: string): string {
  const ext = (path.split(".").pop() ?? "").toLowerCase();
  if (["png", "jpg", "jpeg", "gif", "webp", "svg"].includes(ext)) return placeholderImage(path);
  return dataUrl(MIME[ext] ?? "text/plain", fileText(path));
}

export function offlineDatasetCsvUrl(name: string): string {
  return dataUrl("text/csv", toCsv(TABLES.find((t) => t.info.name === name) ?? TABLES[0]));
}

/**
 * The eval report for <iframe src>. Callers append `&v=<nonce>` to the URL, so
 * the document ends in an open comment that swallows the suffix.
 */
export function offlineReportUrl(format: "html" | "md"): string {
  return format === "md" ? dataUrl("text/markdown", EVAL_REPORT_MD) : dataUrl("text/html", EVAL_REPORT_HTML + "<!--");
}

export function offlineUpload(files: File[]): UploadResult {
  const batch = String(T0);
  return { data_dir: `/workspace/uploads/${batch}`, relative_dir: `uploads/${batch}`, files: files.map((f) => f.name) };
}

// ----------------------------------------------------------- AIDE runs

const AIDE_RUN = "aide-offline-001";

const JOURNAL = [
  { id: "n0", parent_id: null, step: 0, stage: "draft", plan: "Baseline: gradient boosting on the raw features.", code: "model = GradientBoostingRegressor()\nmodel.fit(X_train, y_train)\nprint(rmse(model, X_val, y_val))", analysis: "Runs clean. Validation RMSE 0.412.", metric: 0.412, lower_is_better: true, is_buggy: false, ctime: ago(7200) },
  { id: "n1", parent_id: null, step: 1, stage: "draft", plan: "Linear model with one-hot encoded categoricals.", code: "model = Ridge(alpha=1.0)\nmodel.fit(X_train_ohe, y_train)", analysis: "Shape mismatch between train and validation encodings.", metric: null, lower_is_better: true, is_buggy: true, term_out: "ValueError: X has 14 features, but Ridge is expecting 15 features", exit_code: 1, ctime: ago(7100) },
  { id: "n2", parent_id: "n1", step: 2, stage: "debug", plan: "Fit the encoder on train only and reuse it for validation.", code: "enc = OneHotEncoder(handle_unknown='ignore').fit(X_train[cat])\nmodel = Ridge(alpha=1.0)", analysis: "Fixed. Validation RMSE 0.468, worse than the boosted baseline.", metric: 0.468, lower_is_better: true, is_buggy: false, ctime: ago(7000) },
  { id: "n3", parent_id: "n0", step: 3, stage: "improve", plan: "Add ratio features and tune the learning rate.", code: "X['mrr_per_user'] = X.mrr / X.users\nmodel = GradientBoostingRegressor(learning_rate=0.05, n_estimators=400)", analysis: "Validation RMSE 0.371.", metric: 0.371, lower_is_better: true, is_buggy: false, ctime: ago(6900) },
  { id: "n4", parent_id: "n3", step: 4, stage: "improve", plan: "Early stopping on a held-out fold.", code: "model = GradientBoostingRegressor(learning_rate=0.05, n_estimators=2000, n_iter_no_change=20)", analysis: "Validation RMSE 0.349, the best so far.", metric: 0.349, lower_is_better: true, is_buggy: false, ctime: ago(6800) },
];

const AIDE_REPORT = `# AIDE run ${AIDE_RUN}\n\n${NOTE}\n\nFive attempts, one bug fixed along the way. The best solution (step 4) is a gradient-boosted regressor with ratio features and early stopping: validation RMSE **0.349**, down from 0.412 for the baseline.\n`;

// ------------------------------------------------------------------- jobs

interface Job {
  summary: JobSummary;
  result: JobResult | E.EvalJobResult | null;
  error: string | null;
  events: JobEvent[];
  /** set on a job started in this page: its status follows the clock */
  bornMs?: number;
}

const jobs = new Map<string, Job>();
let jobSeq = 0;

function reactResult(): JobResult {
  return { outcome: "complete", summary: `${NOTE}\n\n${TRACE.summary ?? ""}`, session_id: TRACE.id };
}

function aideResult(): JobResult {
  return { run_id: AIDE_RUN, steps_done: JOURNAL.length, best_metric: 0.349, solution_path: `runs/${AIDE_RUN}/solution.py`, report_path: `runs/${AIDE_RUN}/report.md` };
}

function resultFor(method: Method): Job["result"] {
  if (method === "aide") return aideResult();
  if (method === "eval") return evalJobResult(EVAL_RUNS[0]);
  return reactResult();
}

function seedJob(id: string, task: string, method: Method, status: JobStatus, created: number, error: string | null = null): void {
  const done = status === "complete";
  const result = done ? resultFor(method) : null;
  const events: JobEvent[] = [
    { ts: created, type: "status", status: "queued" },
    { ts: created + 1, type: "status", status: "running" },
  ];
  if (method === "aide") {
    let best: number | null = null;
    for (const n of JOURNAL) {
      if (n.metric != null) best = best == null ? n.metric : Math.min(best, n.metric);
      events.push({ ts: created + 10 + n.step * 20, type: "node", step: n.step, stage: n.stage, is_buggy: n.is_buggy, metric: n.metric, best_metric: best });
    }
  } else if (method !== "eval") {
    events.push({ ts: created + 2, type: "session", session_id: TRACE.id });
  }
  events.push({ ts: created + 90, type: "status", status, result: result as JobResult | null, error });
  jobs.set(id, {
    summary: {
      id,
      task,
      method,
      status,
      created,
      started: created + 1,
      finished: created + 90,
      cancel_requested: false,
      session_id: method === "react" || method === "team" ? TRACE.id : null,
      run_id: method === "aide" ? AIDE_RUN : method === "eval" ? EVAL_RUNS[0].run_id : null,
      n_events: events.length,
      last_event: events[events.length - 1],
      pending_approvals: [],
      usage: { input_tokens: 48_210, output_tokens: 6_340, cache_read_tokens: 12_800, calls: 17, in_flight_output_tokens: 0, estimated: false, cost: 0.042, currency: "USD", elapsed_s: 89 },
    },
    result,
    error,
    events,
  });
}

/** A job started from the UI: queued, then running, then complete a few seconds later. */
function startJob(task: string, method: Method, runId: string | null = null): JobSummary {
  const id = `offline-job-${++jobSeq}-${Date.now().toString(36)}`;
  const created = Date.now() / 1000;
  seedJob(id, task, method, "complete", created);
  const job = jobs.get(id)!;
  job.bornMs = Date.now();
  if (runId) job.summary.run_id = runId;
  return view(job, 0);
}

function view(job: Job, since: number): JobDetail & { events_from: number } {
  let status = job.summary.status;
  if (job.bornMs !== undefined && status === "complete") {
    const age = Date.now() - job.bornMs;
    status = age < 700 ? "queued" : age < 4000 ? "running" : "complete";
  }
  const live = status === "queued" || status === "running";
  // while "running", everything but the final status event has happened
  const events = live ? job.events.slice(0, status === "queued" ? 1 : -1) : job.events;
  return {
    ...job.summary,
    status,
    finished: live ? null : job.summary.finished,
    started: status === "queued" ? null : job.summary.started,
    n_events: events.length,
    last_event: events[events.length - 1] ?? null,
    result: live ? null : (job.result as JobResult | null),
    error: live ? null : job.error,
    events: events.slice(since),
    events_from: since,
  };
}

// ------------------------------------------------------------------ evals

const CANDIDATES = ["gemma-4-31b", "qwen-3-72b"] as const;
const EVAL_METRICS = ["exact_match", "rouge_l", "judge_rubric"];

const EVAL_CONFIG: E.EvalConfig = {
  goal: "Pick the better model for customer-support answers",
  dataset: { path: "uploads/1787568592/support_qa.jsonl", field_mapping: { input: "question", reference: "answer" } },
  candidates: CANDIDATES.map((name) => ({ name, provider: "openai-compatible", model: name, base_url: "http://localhost:8001/v1", temperature: 0 })),
  judge: {
    model: { name: "judge", provider: "deployed", model: "nemotron-3-ultra" },
    mode: "rubric",
    pass_threshold: 0.7,
    rubric: [
      { name: "correct", description: "The answer is factually right.", binary: true },
      { name: "helpful", description: "The answer resolves the customer's question.", scale: 5 },
    ],
  },
  metrics: EVAL_METRICS.map((name) => ({ name })),
  sampling: { mode: "random", sample_size: 60, seed: 7 },
  execution: { concurrency: 4, budget_usd: 5, preflight: true },
  gates: [{ metric: "gemma-4-31b/judge_rubric.mean", op: ">=", threshold: 0.7, min_samples: 30 }],
  reporting: { formats: ["md", "html"], slice_by: ["category"] },
};

const EVAL_YAML = `# Offline demo config: canned sample data, nothing runs.
goal: Pick the better model for customer-support answers
dataset:
  path: uploads/1787568592/support_qa.jsonl
  field_mapping:
    input: question
    reference: answer
candidates:
  - name: gemma-4-31b
    provider: openai-compatible
    model: gemma-4-31b
    base_url: http://localhost:8001/v1
    temperature: 0
  - name: qwen-3-72b
    provider: openai-compatible
    model: qwen-3-72b
    base_url: http://localhost:8001/v1
    temperature: 0
judge:
  model:
    provider: deployed
  mode: rubric
  pass_threshold: 0.7
metrics:
  - name: exact_match
  - name: rouge_l
  - name: judge_rubric
sampling:
  mode: random
  sample_size: 60
  seed: 7
execution:
  concurrency: 4
  budget_usd: 5
gates:
  - metric: gemma-4-31b/judge_rubric.mean
    op: ">="
    threshold: 0.7
    min_samples: 30
`;

const PLAN: E.Plan = {
  candidates: CANDIDATES.map((name) => ({ name, provider: "openai-compatible", model: name, base_url: "http://localhost:8001/v1", temperature: 0 })),
  metrics: EVAL_METRICS,
  judge: { provider: "deployed", model: "nemotron-3-ultra", base_url: null, mode: "rubric", criteria: ["correct", "helpful"], decompose: false, ensemble: null },
  sampling: { mode: "random", sample_size: 60, seed: 7 },
  gates: [{ metric: "gemma-4-31b/judge_rubric.mean", op: ">=", threshold: 0.7, min_samples: 30 }],
  config_hash: "0ff11ne0",
};

function metric(mean: number, n = 60): E.CandidateMetric {
  return { mean, ci95_low: +(mean - 0.06).toFixed(3), ci95_high: +(mean + 0.06).toFixed(3), n, errors: 0, pass_rate: +(mean * 0.95).toFixed(3) };
}

function slice(mean: number, n: number): E.SliceMetric {
  return { mean, ci95_low: +(mean - 0.1).toFixed(3), ci95_high: +(mean + 0.1).toFixed(3), n };
}

function candidate(scores: [number, number, number], cost: number, latency: number): E.CandidateSummary {
  const metrics = Object.fromEntries(EVAL_METRICS.map((m, i) => [m, metric(scores[i])]));
  return {
    samples: 60,
    failures: 1,
    failure_rate: 0.017,
    cost_usd: cost,
    cache_hits: 4,
    latency_s_avg: latency,
    tokens_in: 21_400,
    tokens_out: 9_800,
    pass_rate: +(scores[2] * 0.95).toFixed(3),
    metrics,
    slices: {
      category: {
        billing: Object.fromEntries(EVAL_METRICS.map((m, i) => [m, slice(+(scores[i] + 0.04).toFixed(3), 22)])),
        technical: Object.fromEntries(EVAL_METRICS.map((m, i) => [m, slice(+(scores[i] - 0.05).toFixed(3), 24)])),
        account: Object.fromEntries(EVAL_METRICS.map((m, i) => [m, slice(scores[i], 14)])),
      },
    },
  };
}

interface EvalRun {
  run_id: string;
  created: number;
  scores: Record<string, [number, number, number]>;
}

const EVAL_RUNS: EvalRun[] = [
  { run_id: "eval-offline-002", created: ago(5400), scores: { "gemma-4-31b": [0.42, 0.61, 0.78], "qwen-3-72b": [0.38, 0.57, 0.71] } },
  { run_id: "eval-offline-001", created: ago(3 * 86_400), scores: { "gemma-4-31b": [0.4, 0.58, 0.74], "qwen-3-72b": [0.39, 0.56, 0.72] } },
];

function gates(run: EvalRun): E.GateResult[] {
  const value = run.scores["gemma-4-31b"][2];
  return [{ gate: "gemma-4-31b/judge_rubric.mean >= 0.7", value, passed: value >= 0.7, reason: `${value} >= 0.7 over 60 samples` }];
}

function evalSummary(run: EvalRun): E.RunSummary {
  const [a, b] = CANDIDATES;
  const delta = +(run.scores[a][2] - run.scores[b][2]).toFixed(3);
  return {
    run_id: run.run_id,
    goal: EVAL_CONFIG.goal ?? "",
    generated_at: run.created + 300,
    seed: 7,
    sampled: true,
    dataset_rows_used: 60,
    config_hash: PLAN.config_hash,
    dataset_hash: "d4t4s3t0",
    candidates: {
      [a]: candidate(run.scores[a], 0.84, 2.1),
      [b]: candidate(run.scores[b], 1.12, 3.4),
    },
    comparisons: [
      {
        a,
        b,
        n_shared: 60,
        metrics: {
          judge_rubric: { delta, ci: [+(delta - 0.05).toFixed(3), +(delta + 0.05).toFixed(3)], test: "paired bootstrap", p: delta > 0.04 ? 0.012 : 0.41, verdict: delta > 0.04 ? `${a} better` : "no significant difference" },
          rouge_l: { delta: 0.04, ci: [-0.01, 0.09], test: "paired bootstrap", p: 0.11, verdict: "no significant difference" },
        },
      },
    ],
    gates: gates(run),
    gates_passed: true,
    caveats: ["Offline demo: canned sample data, no model was called.", "60 of 120 rows sampled; slices under 20 rows are indicative only."],
    failure_analysis: null,
    judge_diagnostics: { verbosity_bias_corr: 0.08, format_bias: null, pairwise_flip_rates: null, calibration: null },
    stage2_recommendation: null,
    environment: null,
  };
}

function evalDetail(run: EvalRun): E.RunDetail {
  return {
    run_id: run.run_id,
    status: "complete",
    summary: evalSummary(run),
    config: EVAL_CONFIG,
    checkpoint: { cost_so_far: 1.96, selected_ids: [], seed: 7 },
    artifacts: { "report.md": true, "report.html": true, "summary.json": true, "results.jsonl": true },
    job: null,
    next_action: null,
  };
}

function headline(run: EvalRun): Record<string, E.HeadlineCandidate> {
  return Object.fromEntries(
    CANDIDATES.map((name) => [
      name,
      {
        samples: 60,
        failure_rate: 0.017,
        cost_usd: name === CANDIDATES[0] ? 0.84 : 1.12,
        metrics: Object.fromEntries(
          EVAL_METRICS.map((m, i) => {
            const mean = run.scores[name][i];
            return [m, { mean, ci95: [+(mean - 0.06).toFixed(3), +(mean + 0.06).toFixed(3)] as [number, number], pass_rate: +(mean * 0.95).toFixed(3) }];
          }),
        ),
      },
    ]),
  );
}

function evalJobResult(run: EvalRun): E.EvalJobResult {
  const summary = evalSummary(run);
  return {
    method: "eval",
    run_id: run.run_id,
    run_dir: `eval_runs/${run.run_id}`,
    goal: summary.goal,
    candidates: Object.fromEntries(
      Object.entries(summary.candidates).map(([name, c]) => [
        name,
        { samples: c.samples, failure_rate: c.failure_rate, cost_usd: c.cost_usd, metrics: Object.fromEntries(Object.entries(c.metrics).map(([m, v]) => [m, { mean: v.mean, pass_rate: v.pass_rate }])) },
      ]),
    ),
    gates: summary.gates,
    gates_passed: summary.gates_passed,
    caveats: summary.caveats,
    report_url: `/api/eval/runs/${run.run_id}/report?format=html`,
    page_url: `/evals/${run.run_id}`,
    next_action: null,
  };
}

const QA: [string, string, string][] = [
  ["billing", "How do I update the card on my account?", "Open Settings, then Billing, then Payment method, and choose Replace card."],
  ["billing", "Why was I charged twice this month?", "A plan change mid-cycle creates a prorated charge next to the regular one."],
  ["technical", "The export button does nothing in Safari.", "Allow pop-ups for the site; the export opens in a new window."],
  ["technical", "Can I rotate my API key without downtime?", "Yes. Create a second key, switch your clients, then revoke the first."],
  ["account", "How do I transfer ownership of a workspace?", "The owner opens Members, picks the new owner and chooses Transfer ownership."],
  ["account", "Is there a way to merge two accounts?", "Not automatically. Support can move workspaces from one account to the other."],
];

function resultRows(): E.ResultRow[] {
  const rows: E.ResultRow[] = [];
  CANDIDATES.forEach((cand, ci) => {
    QA.forEach(([category, input, reference], i) => {
      const failed = (i + ci) % 5 === 4;
      const judge = failed ? 0.3 : +(0.72 + ((i * 7 + ci * 3) % 5) * 0.05).toFixed(2);
      rows.push({
        candidate: cand,
        sample_id: `s${String(i + 1).padStart(3, "0")}`,
        input,
        output: failed ? "I'm not sure, please contact support." : reference.replace("Open ", "Go to ").replace("Yes. ", "Yes, you can. "),
        reference,
        scores: { exact_match: failed ? 0 : (i + ci) % 2, rouge_l: failed ? 0.12 : +(0.55 + i * 0.04).toFixed(2), judge_rubric: judge },
        passed: { exact_match: !failed && (i + ci) % 2 === 1, rouge_l: !failed, judge_rubric: !failed },
        metric_details: {
          judge_rubric: {
            reasoning: failed ? "The answer deflects instead of resolving the question." : "The answer matches the reference and resolves the question.",
            criteria: { correct: { verdict: failed ? "fail" : "pass" }, helpful: { verdict: failed ? "fail" : "pass" } },
          },
        },
        metric_errors: {},
        error: null,
        latency_s: +(1.6 + i * 0.3 + ci).toFixed(2),
        tokens_in: 340 + i * 12,
        tokens_out: 150 + i * 9,
        cost_usd: 0.014,
        cached: i === 0,
        metadata: { category },
      });
    });
  });
  return rows;
}

const EVAL_REPORT_MD = `# Evaluation report\n\n${NOTE}\n\n**Goal:** ${EVAL_CONFIG.goal}\n\n| Candidate | exact_match | rouge_l | judge_rubric | Cost (USD) |\n| --- | ---: | ---: | ---: | ---: |\n| gemma-4-31b | 0.42 | 0.61 | 0.78 | 0.84 |\n| qwen-3-72b | 0.38 | 0.57 | 0.71 | 1.12 |\n\nGate \`gemma-4-31b/judge_rubric.mean >= 0.7\` passed.\n`;

const EVAL_REPORT_HTML = htmlPage(
  "Evaluation report",
  `<h1>Evaluation report</h1><p><em>Offline demo: this is canned sample data, no agent ran.</em></p><p><strong>Goal:</strong> ${EVAL_CONFIG.goal}</p><table><tr><th>Candidate</th><th>exact_match</th><th>rouge_l</th><th>judge_rubric</th><th>Cost (USD)</th></tr><tr><td>gemma-4-31b</td><td>0.42</td><td>0.61</td><td>0.78</td><td>0.84</td></tr><tr><td>qwen-3-72b</td><td>0.38</td><td>0.57</td><td>0.71</td><td>1.12</td></tr></table><p>Gate <code>gemma-4-31b/judge_rubric.mean &gt;= 0.7</code> passed.</p>`,
);

const EVAL_FILES: E.RunFile[] = [
  { path: "report.md", size: EVAL_REPORT_MD.length },
  { path: "report.html", size: EVAL_REPORT_HTML.length },
  { path: "summary.json", size: 6_412 },
  { path: "results.jsonl", size: 48_930 },
  { path: "config.yaml", size: EVAL_YAML.length },
];

function evalRun(id: string): EvalRun {
  return EVAL_RUNS.find((r) => r.run_id === id) ?? { ...EVAL_RUNS[0], run_id: id };
}

// seeded once the eval tables above exist (an eval job's result reads them)
seedJob("offline-job-react", TRACE.task, "react", "complete", ago(3600));
seedJob("offline-job-aide", "Predict churn rate from the product metrics; minimise RMSE", "aide", "complete", ago(7200));
seedJob("offline-job-eval", EVAL_CONFIG.goal ?? "eval", "eval", "complete", ago(5400));
seedJob("offline-job-failed", "Forecast next quarter's MRR per product line", "react", "failed", ago(2 * 86_400), "LLMError: the model endpoint did not answer (offline demo)");

// ---------------------------------------------------------- workspaces

const workspaces = new Map<string, ServerWorkspace>();
const workspaceStates = new Map<string, unknown>();
let workspaceSeq = 0;

// ----------------------------------------------------------------- router

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}
function text(body: string, type = "text/plain"): Response {
  return new Response(body, { status: 200, headers: { "Content-Type": type } });
}
const noContent = () => new Response(null, { status: 204 });
const notFound = (what: string) => json({ detail: `${what} not found (offline demo)` }, 404);

function route(method: string, parts: string[], p: URLSearchParams, body: Record<string, unknown>): Response {
  const [, area, a, b, c] = parts; // parts[0] === "api"
  const get = method === "GET";

  if (area === "auth") {
    if (a === "me") return json(USER);
    if (a === "ws-token") return json({ token: "offline", expires_in: 60 });
    if (a === "sessions" && get) {
      const now = new Date().toISOString();
      return json({ sessions: [{ id: "offline-browser", kind: "browser", label: "This browser", created_at: now, last_seen_at: now, expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(), user_agent: typeof navigator === "undefined" ? null : navigator.userAgent, current: true }] });
    }
    return noContent();
  }

  if (area === "workspaces") {
    if (!a) {
      if (get) return json({ workspaces: [...workspaces.values()] });
      const now = Date.now() / 1000;
      const row: ServerWorkspace = { id: `offline-ws-${++workspaceSeq}`, name: String(body.name ?? "Workspace"), created_at: now, updated_at: now, last_job_at: null, running_job_id: null };
      workspaces.set(row.id, row);
      return json(row);
    }
    const row = workspaces.get(a);
    if (!row) return notFound("Workspace");
    if (b === "state") {
      if (get) return json({ workspace_id: a, state: workspaceStates.get(a) ?? null });
      workspaceStates.set(a, body);
      return json({ workspace_id: a, saved: true });
    }
    if (method === "DELETE") {
      workspaces.delete(a);
      workspaceStates.delete(a);
      return noContent();
    }
    if (method === "PATCH") {
      row.name = String(body.name ?? row.name);
      row.updated_at = Date.now() / 1000;
    }
    return json(row);
  }

  if (area === "jobs") {
    if (!a) {
      if (get) {
        const all = [...jobs.values()].map((j) => view(j, 0));
        return json({ jobs: all.sort((x, y) => y.created - x.created) });
      }
      return json(startJob(String(body.task ?? ""), (body.method as Method) ?? "react"));
    }
    const job = jobs.get(a);
    if (!job) return notFound("Job");
    if (b === "cancel") {
      job.bornMs = undefined;
      job.summary = { ...job.summary, status: "cancelled", cancel_requested: true, finished: Date.now() / 1000 };
      job.result = null;
      job.events = [...job.events.slice(0, -1), { ts: Date.now() / 1000, type: "status", status: "cancelled" }];
    }
    return json(view(job, get ? Number(p.get("since") ?? 0) || 0 : 0));
  }

  if (area === "uploads") {
    if (!get) return json({ deleted: a });
    return json({ uploads: [{ batch: "1787568592", data_dir: "/workspace/uploads/1787568592", relative_dir: "uploads/1787568592", created: ago(4000), files: [{ name: "saas_product_metrics_q3.csv", size: toCsv(TABLES[0]).length }] }] });
  }

  if (area === "sessions") return a ? json(sessionDetail(a)) : json({ sessions: SESSIONS });

  if (area === "runs") {
    if (!a) return json({ runs: [{ run_id: AIDE_RUN, nodes: JOURNAL.length, best_metric: 0.349 }] });
    if (b === "files") return json({ files: [{ path: "solution.py", size: 1_840 }, { path: "report.md", size: AIDE_REPORT.length }, { path: "journal.json", size: 9_216 }] });
    return json({ run_id: a, journal: JOURNAL, report_markdown: AIDE_REPORT, best_metric: 0.349 });
  }

  if (area === "workspace") {
    const path = p.get("path") ?? "";
    if (a === "files") return json({ path, entries: listDir(path) });
    return text(fileText(path), path.endsWith(".json") ? "application/json" : "text/plain");
  }

  if (area === "playbook") return json({ playbook: PLAYBOOK_MD });

  if (area === "data") {
    if (!b) return json({ datasets: TABLES.map((t) => t.info) });
    const table = TABLES.find((t) => t.info.name === b);
    if (!table) return notFound("Dataset");
    if (c === "rows") return json(tableRows(table, p));
    const stats = columnStats(table, parts[5] ?? "");
    return stats ? json(stats) : notFound("Column");
  }

  if (area === "eval") {
    if (a === "datasets") return json({ datasets: [{ path: "uploads/1787568592/support_qa.jsonl", name: "support_qa.jsonl", size: 184_320, rows: 120, modified: ago(86_400) }, { path: CSV_PATH, name: "saas_product_metrics_q3.csv", size: 612, rows: 9, modified: ago(4000) }], workspace: "/workspace" } satisfies E.DatasetsResponse);
    if (a === "endpoints") return json({ deployed: { provider: "deployed", model: "nemotron-3-ultra", base_url: "http://localhost:8001/v1" }, api_key_envs: ["OPENAI_API_KEY", "ANTHROPIC_API_KEY"], providers: ["deployed", "openai-compatible", "anthropic", "hf-local", "mock"] } satisfies E.EndpointsResponse);
    if (a === "metrics") {
      const list: [string, E.MetricGroup, boolean][] = [["exact_match", "deterministic", false], ["rouge_l", "deterministic", false], ["bleu", "deterministic", false], ["embedding_similarity", "embedding", false], ["code_exec", "code", false], ["judge_rubric", "judge", true], ["judge_pairwise", "judge", true], ["rag_faithfulness", "rag", true], ["toxicity", "safety", false], ["tool_call_accuracy", "trajectory", false]];
      return json({ metrics: list.map(([name, group, needs_judge]) => ({ name, group, needs_judge })) } satisfies E.MetricsResponse);
    }
    if (a === "example") return text(EVAL_YAML, "text/yaml");
    if (a === "design") return json({ config: EVAL_CONFIG, yaml: EVAL_YAML, rationale: "Offline demo: a canned design. Two candidates on a 60-row sample, scored by exact match, ROUGE-L and a rubric judge.", notes: ["No model was called to produce this config."], plan: PLAN } satisfies E.DesignResponse);
    if (a === "validate") return json({ ok: true, errors: [], warnings: ["Offline demo: the config was not checked."], dataset: { total_rows: 120, valid_rows: 120, malformed: 0, exact_duplicates: 0, near_duplicates: 2, oversized: 0, avg_input_tokens: 42, avg_reference_tokens: 31 }, lines: ["dataset: 120 rows, 120 valid", "2 candidates, 3 metrics, 1 gate"], plan: PLAN } satisfies E.ValidateResponse);
    if (a === "estimate") {
      const model = (name: string, cost: number): E.EstimateModel => ({ name, requests: 60, tokens_in: 21_400, tokens_out: 9_800, cost_usd: cost });
      return json({ rows: 60, sampled: true, models: [model(CANDIDATES[0], 0.84), model(CANDIDATES[1], 1.12)], judge: { ...model("judge", 0.62), requests: 120 }, total_cost_usd: 2.58, total_requests: 240, est_minutes: 4, lines: ["60 rows × 2 candidates + 120 judge calls", "about $2.58, about 4 minutes"], budget_usd: 5, exceeds_budget: false } satisfies E.EstimateResponse);
    }
    if (a === "ping") {
      const check = (role: E.PingRole, name: string): E.PingCheck => ({ role, name, provider: role === "judge" ? "deployed" : "openai-compatible", model: name, base_url: "http://localhost:8001/v1", ok: null, latency_s: null, error: null, reply: null });
      return json({ ok: true, checks: [check("candidate", CANDIDATES[0]), check("candidate", CANDIDATES[1]), check("judge", "nemotron-3-ultra")] } satisfies E.PingResponse);
    }
    if (a === "auto") return json(startJob(String(body.goal ?? EVAL_CONFIG.goal), "eval"));
    if (a === "compare") {
      const pair = (cand: string, m: string, delta: number, p: number, verdict: string): E.ComparePair => ({ candidate: cand, metric: m, delta, ci: [+(delta - 0.05).toFixed(3), +(delta + 0.05).toFixed(3)], test: "paired bootstrap", p, verdict });
      const pairs = [pair(CANDIDATES[0], "judge_rubric", 0.04, 0.09, "no significant change"), pair(CANDIDATES[0], "rouge_l", 0.03, 0.21, "no significant change"), pair(CANDIDATES[1], "judge_rubric", -0.01, 0.74, "no significant change")];
      return json({ baseline_run: String(body.baseline ?? EVAL_RUNS[1].run_id), candidate_run: String(body.run ?? EVAL_RUNS[0].run_id), pairs, regressions: [], warnings: ["Offline demo: canned comparison."], passed: true, markdown: `## Comparison\n\n${NOTE}\n\nNo regressions against the baseline.\n` } satisfies E.CompareResponse);
    }
    if (a === "runs") {
      if (!b) {
        if (!get) return json(startJob(EVAL_CONFIG.goal ?? "eval", "eval"));
        const runs: E.RunListItem[] = EVAL_RUNS.map((r) => ({ run_id: r.run_id, status: "complete", goal: EVAL_CONFIG.goal ?? "", created: r.created, candidates: [...CANDIDATES], headline: headline(r), gates_passed: true, job: null }));
        return json({ runs, root: "/workspace/eval_runs" } satisfies E.RunsResponse);
      }
      const run = evalRun(b);
      if (!c) return method === "DELETE" ? json({ deleted: b } satisfies E.DeleteResponse) : json(evalDetail(run));
      if (c === "resume") return json(startJob(EVAL_CONFIG.goal ?? "eval", "eval", b));
      if (c === "report") {
        if (!get) return json({ run_id: b, summary: evalSummary(run) } satisfies E.RebuildReportResponse);
        return p.get("format") === "md" ? text(EVAL_REPORT_MD, "text/markdown") : text(EVAL_REPORT_HTML, "text/html");
      }
      if (c === "results") {
        let rows = resultRows();
        const cand = p.get("candidate");
        const sample = p.get("sample_id");
        if (cand) rows = rows.filter((r) => r.candidate === cand);
        if (sample) rows = rows.filter((r) => r.sample_id === sample);
        if (p.get("only_failed") === "true") rows = rows.filter((r) => Object.values(r.passed).some((ok) => !ok));
        const offset = Number(p.get("offset") ?? 0) || 0;
        const limit = Number(p.get("limit") ?? 50) || 50;
        return json({ run_id: b, total: rows.length, offset, limit, rows: rows.slice(offset, offset + limit) } satisfies E.ResultsResponse);
      }
      if (c === "files") return json({ run_id: b, files: EVAL_FILES } satisfies E.FilesResponse);
      if (c === "calibrate") return json({ run_id: b, calibration: { kappa: 0.71, spearman: 0.78, n: Array.isArray(body.labels) ? body.labels.length : 0 } } satisfies E.CalibrateResponse);
    }
  }

  return notFound(`${method} /${parts.join("/")}`);
}

/** The offline stand-in for `fetch(API_BASE + path)`: same paths, same shapes. */
export async function offlineRequest(path: string, init?: RequestInit): Promise<Response> {
  const url = new URL(path, "http://offline.local");
  const method = (init?.method ?? "GET").toUpperCase();
  let body: Record<string, unknown> = {};
  if (typeof init?.body === "string") {
    try {
      const parsed: unknown = JSON.parse(init.body);
      if (parsed && typeof parsed === "object") body = parsed as Record<string, unknown>;
    } catch {
      /* a non-JSON body carries nothing the demo reads */
    }
  }
  // long enough for loading states to be seen, as with a real server
  await new Promise((r) => setTimeout(r, 120));
  const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  return route(method, parts, url.searchParams, body);
}
