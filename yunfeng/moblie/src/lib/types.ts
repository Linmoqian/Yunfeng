// 移动端薄客户端协议类型：镜像电脑侧 yunfeng-server / yunfeng-gateway 的任务契约。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
// 后端事实来源在电脑侧，这里只定义 API 边界类型。

export type TaskStatus =
  | "running"
  | "waiting_input"
  | "waiting_approval"
  | "failed"
  | "completed"
  | "archived";

export type TaskPhase =
  | "understanding"
  | "planning"
  | "implementing"
  | "verifying"
  | "committing"
  | "done"
  | "unknown";

export interface TaskModelRef {
  provider: string;
  modelId: string;
}

export interface TaskState {
  /** 当前连接已核实的服务代次，与上次落盘的任务代次分开。 */
  serviceGeneration?: number;
  runtime?: RuntimeProgress;
  summary?: RuntimeSummary;
  schemaVersion: number;
  id: string;
  sessionId: string;
  cwd: string;
  title: string;
  source: "task" | "legacy" | "history";
  status: TaskStatus;
  phase: TaskPhase;
  currentAction: string;
  attentionReason?: string;
  model?: TaskModelRef;
  thinkingLevel?: string;
  activeToolNames: string[];
  pendingApprovalIds: string[];
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  archivedAt?: string;
  lastEventSeq: number;
}

export interface RuntimeProgress {
  schemaVersion: 1;
  workflowId: string;
  goalId: string;
  runId: string;
  agentId: string;
  version: number;
  generation: number;
  business: "development" | "research" | "team" | "personal";
  desired: "active" | "paused" | "stopped";
  actual: "running" | "waiting" | "approval" | "paused" | "completed" | "failed" | "archived" | "reconciling";
}

export interface RuntimeSummary {
  nodeId?: string;
  cycle?: number;
  phase?: string;
  planVersion?: number;
  trigger?: string;
  assignmentStatus?: string;
  activities: Array<{
    activityId: string; kind: string; attempt: number; startedAt: string; completedAt?: string;
    receipt?: string; status: "running" | "succeeded" | "failed" | "unknown" | "cancelled";
  }>;
  receipts: Array<{ id: string; action: string; at: string; late?: boolean }>;
}

export interface TaskSnapshot { task: TaskState; generation: number }

export type TaskCommand =
  | { type: "getQueue" }
  | { type: "prompt"; message: string }
  | { type: "steer"; message: string }
  | { type: "followUp"; message: string }
  | { type: "abort" }
  | { type: "retry" }
  | { type: "setModel"; provider: string; modelId: string }
  | { type: "complete" }
  | { type: "reopen" }
  | { type: "archive" };

export interface TaskListResponse {
  tasks: TaskState[];
  nextCursor?: string;
  total: number;
}

export interface TaskStreamEvent {
  id?: string;
  taskId?: string;
  seq?: number;
  type: string;
  data?: unknown;
}

export interface SessionMessage {
  id?: string;
  role: string;
  content: unknown;
  timestamp?: string | number;
  [key: string]: unknown;
}

export interface ModelOption {
  id: string;
  name: string;
  provider: string;
}

export interface ModelsData {
  models: Record<string, string>;
  modelList: ModelOption[];
  defaultModel: { provider: string; modelId: string } | null;
  thinkingLevels: Record<string, string[]>;
  thinkingLevelMaps: Record<string, Record<string, string | null>>;
  thinkingLevelPins: Record<string, string>;
  modelError?: string;
  modelScopeWarnings?: string[];
}

export interface GatewayHealth {
  ok: boolean;
  service: string;
  version: string;
  auth: { required: boolean; header: string };
  upstream: { url: string; reachable: boolean };
  allowedPaths: string[];
}

export type InterventionKind = "confirm" | "select" | "input";

export interface TaskIntervention {
  id: string;
  taskId: string;
  kind: InterventionKind;
  title: string;
  message: string;
  options?: string[];
  defaultValue?: string;
  safeLabel?: string;
  impact?: string;
  status: "pending" | "resolved" | "timed_out";
  createdAt: string;
  resolvedAt?: string;
}

// ---- 移动后端（配对 + RustDesk sidecar）----
export interface PairResult {
  deviceId: string;
  token: string;
}
