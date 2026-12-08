/**
 * Shapes of the Swarn team backend (docs/inte.md §4–§9). Every field the server
 * may leave out is optional or nullable here: the UI is drawn for missing data.
 */

// ------------------------------------------------------------ meta, settings

export interface Settings {
  model: string;
  endpoint?: string;
  max_iterations: number;
  effort: string | null;
  effort_levels: string[];
  /** auto-approve: skips every approval card */
  yolo: boolean;
  pattern: string;
  patterns: string[];
  memory: boolean;
  memory_note?: string;
  verbose: boolean;
}

export type SettingsPatch = Partial<Pick<Settings, "model" | "max_iterations" | "effort" | "pattern" | "yolo" | "memory" | "verbose">>;

export interface Specialist {
  name: string;
  title: string;
  group?: string;
  description?: string;
  capabilities?: string[];
  source?: string;
  roles?: string[];
  core?: boolean;
}

export interface Meta {
  version: string;
  settings: Settings;
  specialists: Specialist[];
  specialist_roles?: Record<string, unknown>;
  workspace?: string;
  current_run: RunSummary | null;
}

// ------------------------------------------------------------------- runs

export interface Usage {
  input_tokens?: number;
  output_tokens?: number;
  calls?: number;
}

export interface Routing {
  pattern?: string;
  specialists?: string[];
  reason?: string;
  source?: string;
  confidence?: number;
}

export interface Estimate {
  elapsed_s?: number | null;
  steps_total?: number | null;
  steps_done?: number | null;
  estimated_remaining_s?: number | null;
  usage?: Usage;
  cost?: number | null;
}

export interface RunSummary {
  id: string;
  conversation_id: string;
  message_id?: string;
  status: string;
  is_running: boolean;
  outcome: string | null;
  summary: string | null;
  error: string | null;
  n_events?: number;
  started?: number | null;
  finished?: number | null;
  paused_at?: number | null;
  estimate?: Estimate | null;
  usage?: Usage | null;
  routing?: Routing | null;
  running_agents?: string[];
  pending?: Card[];
  catch_ups?: string[];
  /** only on the resume response */
  catch_up?: string;
}

// ------------------------------------------------------------------- plan

export type PlanState = "idle" | "lead" | "running" | "reviewing" | "awaiting" | "complete" | "failed" | "cancelled";
export type StepStatus = "pending" | "running" | "awaiting" | "completed" | "failed" | "cancelled" | "blocked";
export type Pattern = "single" | "sequential" | "parallel" | "conversation";

export interface ChecklistItem {
  title: string;
  status: "done" | "active" | "pending";
}

export interface PlanStep {
  id: string;
  index: number;
  specialist?: string | null;
  objective?: string | null;
  deliverable?: string | null;
  status: StepStatus | string;
  attempts?: number;
  started?: number | null;
  finished?: number | null;
  duration_s?: number | null;
  checklist?: { completed: number; total: number; items: ChecklistItem[] } | null;
  activity?: { tool?: string; ts?: number } | null;
  tool_calls?: number | null;
  handoff?: string | null;
  follow_up?: string | null;
  summary?: string | null;
  error?: string | null;
  retry_reason?: string | null;
}

export interface PlanStage {
  index: number;
  pattern: Pattern | string;
  source?: string;
  intent?: string | null;
  requirements?: string[];
  answers?: { header?: string; question?: string; answer?: string }[];
  text?: string | null;
  switched_from?: string[];
  steps: PlanStep[];
}

export interface PlanDoc {
  run_id: string;
  version: number;
  updated?: number;
  state: PlanState | string;
  has_plan: boolean;
  current_stage?: number | null;
  progress?: { done?: number; total?: number; percent?: number; running?: string[] } | null;
  stages: PlanStage[];
}

// ------------------------------------------------------------------ cards

export type CardKind = "approval" | "questions" | "escalation" | "input";
export type Risk = "low" | "medium" | "high";

export interface QuestionOption {
  label: string;
  description?: string;
  recommended?: boolean;
}

export interface FormQuestion {
  id: string;
  index?: number;
  header?: string;
  question: string;
  type: "single" | "multi" | "text";
  risk?: Risk;
  allow_text?: boolean;
  recommended?: string | null;
  options?: QuestionOption[];
}

export interface QuestionForm {
  title?: string;
  note?: string;
  timeout_s?: number;
  questions: FormQuestion[];
}

export interface Card {
  id: string;
  kind: CardKind | string;
  question?: string;
  options?: string[];
  default?: string;
  tool?: string | null;
  input?: Record<string, unknown> | null;
  risk?: Risk | string | null;
  agent?: string | null;
  created?: number;
  form?: QuestionForm | null;
  reasons?: string[];
  /** the run has stopped; answering restarts it */
  stateless?: boolean;
  /** on request.resolved: browser | timeout | cancelled */
  via?: string;
}

export interface AnswerBody {
  request_id: string;
  approved?: boolean;
  note?: string;
  approve_all?: boolean;
  answer?: string;
}

// ----------------------------------------------------------------- events

export interface TeamEvent {
  id?: string;
  type: string;
  agent?: string | null;
  parent?: string | null;
  step?: number | null;
  ts?: number;
  data?: Record<string, unknown> | null;
}

/** one row of the activity log */
export interface EventRow {
  event: TeamEvent;
  /** the server's ready-made sentence; null for events fetched over REST */
  text: string | null;
}

export type Frame =
  | { kind: "hello"; version?: string; current_run?: RunSummary | null }
  | { kind: "run"; run: RunSummary }
  | { kind: "plan"; run_id: string; plan: PlanDoc }
  | { kind: "event"; run_id: string; status?: string; text?: string | null; event: TeamEvent }
  | { kind: "request"; run_id: string; request: Card }
  | { kind: "request.resolved"; run_id: string; request: Card }
  | { kind: "note"; run_id: string; text: string };

// ---------------------------------------------------------- conversations

export interface Attachment {
  name: string;
  size?: number;
  path?: string;
}

export interface Why {
  text?: string;
  outcome?: string;
  chain?: { kind?: string; agent?: string; detail?: string }[];
}

export interface UserMessage {
  id: string;
  role: "user";
  text: string;
  ts?: number;
  attachments?: Attachment[];
  data_dir?: string | null;
}

export interface AssistantMessage {
  id: string;
  role: "assistant";
  run_id: string;
  ts?: number;
  started?: number;
  status?: string;
  outcome?: string | null;
  summary?: string | null;
  error?: string | null;
  why?: Why | null;
  usage?: Usage | null;
  elapsed_s?: number | null;
  routing?: Routing | null;
  plan?: PlanDoc | null;
  pending?: unknown;
  artifacts?: Record<string, unknown> | null;
}

export type Message = UserMessage | AssistantMessage;

export interface ConversationSummary {
  id: string;
  title: string;
  created?: number;
  updated?: number;
  turns?: number;
  last_status?: string | null;
}

export interface Conversation extends ConversationSummary {
  messages: Message[];
  /** live summaries of the runs still in the server's memory */
  runs?: Record<string, RunSummary>;
}

export interface SendBody {
  text: string;
  data_dir?: string | null;
  attachments?: Attachment[];
  pattern?: string | null;
  specialists?: string[];
  mode?: string | null;
}

// ---------------------------------------------------------- run read-outs

export interface RunDetail extends RunSummary {
  events?: TeamEvent[];
  plan_state?: PlanDoc | null;
  plan?: string | null;
  story?: string | null;
}

export interface RunFile {
  path: string;
  size?: number;
  mtime?: number;
}

export interface RunReport {
  run?: RunSummary;
  result?: { outcome?: string; error?: string | null; usage?: Usage } | null;
  attribution?: Why | null;
  confidence?: { text?: string } | null;
  story?: string | null;
  estimate?: Estimate | null;
  files?: RunFile[];
  answers?: { kind?: string; tool?: string; answer?: string; via?: string }[];
}

export interface UploadResult {
  data_dir: string;
  relative_dir: string;
  files: Attachment[];
}

export interface HistorySession {
  id: string;
  task?: string;
  outcome?: string | null;
  duration_s?: number | null;
  model?: string;
  started_at?: number;
  [key: string]: unknown;
}
