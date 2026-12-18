// 工作台读取服务端的任务、科研状态与命令。旧会话可以没有运行标识。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
export interface TaskModelRef {
  provider: string;
  modelId: string;
}
export interface TrustRequest { digest: string; maxUses: number; expiresAt: string }
export interface TaskTrust {
  id: string; taskId: string; subject: string; maxUses: number; used: number; expiresAt: string;
  scope: { digest: string; risk: string }; revokedAt?: string;
}

export type ResearchCondition = { kind: "file_exists"; path: string }
  | { kind: "metric"; path: string; key: string; operator: ">" | ">=" | "<" | "<=" | "=="; value: number };
export interface ResearchSuggestion {
  objective: string; source: string; value: string; cost: number; condition: ResearchCondition;
  evidenceJobId: string; at: string; reason?: string; activatedTaskId?: string;
}
export interface NodeRelevance {
  status: "ready" | "unconfigured" | "unavailable"; source: string; model?: string; space?: string;
  matches: { target: string; similarity: number; relation: "progression" | "dependency" | "abstraction" | "related";
    direction: "outgoing" | "incoming" | "undirected"; confidence: number; reason: string }[];
}
export interface NodePresentation { title: string; summary: string }
export interface ResearchMetric { key: string; operator: ">=" | "<=" | "=="; value: number }
export interface ResearchAcceptance {
  input: string; report: string; output?: string; metrics: ResearchMetric[];
  reduction?: { baseline: string; key: string; minimumPercent: number };
}
export type GoalBrief = Partial<Record<"constraints" | "prohibited" | "preferences" | "invariants" | "deliverables", string>>;
export interface ResearchContinuation {
  mode: "suggest" | "explore" | "maintain"; directory?: string; expiresAt: string; maxRuns: number;
  perRun: { maxCycles: number; decisionBudget: number; requests: number; experiments: number };
}
export interface ResearchOptions {
  agentId?: string;
  continuation?: ResearchContinuation;
  authority?: { level: "L4"; uses: ["read", "process", "model", "persist"] };
  brief?: GoalBrief;
  cwd?: string; decisionBudget?: number; decisionModel?: TaskModelRef; skills?: string[];
  acceptance?: ResearchAcceptance;
}
export interface ResearchDecisionState {
  acceptance?: ResearchAcceptance;
  assessment?: {
    status: "met" | "partial" | "unmet" | "unknown" | "expired";
    candidateId?: string; inputSha256?: string; reportSha256?: string; baselineSha256?: string; outputSha256?: string;
    checks: (ResearchMetric & { actual?: number; gap?: number })[]; reason?: string;
  };
  mission: { id: "mission"; objective: string; condition?: ResearchCondition; presentation?: NodePresentation; relevance?: NodeRelevance;
    brief?: GoalBrief; review?: "pending" | "confirmed"; proposedCondition?: ResearchCondition };
  nodes: { presentation?: NodePresentation; id: string; parent: string; objective: string; kind: "group" | "explore" | "execute";
    priority: number; confidence: number; cost: number; expected_gain: number;
    status: "pending" | "running" | "succeeded" | "failed" | "blocked"; attempts: number; jobId?: string; result?: import("./researchComponent").ResearchResult;
    reflection?: string; relevance?: NodeRelevance; report?: import("./researchComponent").ResearchComponentSnapshot }[];
  horizon: string[];
  selectedId?: string;
  budget: { limit: number; spent: number };
  reason: string;
}

export interface RuntimeActivity {
  activityId: string; attemptId: string; attempt: number;
  startedAt: string; completedAt?: string; receipt?: string;
  status: "running" | "succeeded" | "failed" | "cancelled" | "unknown";
}
export interface JobActivity extends RuntimeActivity {
  kind: "job" | "tool" | "file" | "hardware" | "remote";
  jobId: string; stepIndex?: number; retryOf?: string;
  reviews?: { decision: "record" | "abandon" | "replan"; evidence?: string; at: string }[];
}
export interface ModelActivity extends RuntimeActivity {
  kind: "model"; model: TaskModelRef; usage?: { totalTokens: number };
}
export interface TeamIssue {
  id: string; kind?: "meeting" | "dispute"; responsibleId?: string; supersededBy?: string;
  escalation?: { by: string; to: string; at: string };
}
export interface TeamAssignment {
  assignmentId: string; memberId: string;
  status: "pending" | "proposed" | "negotiating" | "rejected" | "accepted" | "executed" | "delivered" | "disputed" | "approved" | "completed" | "cancelled";
  ancestry?: { taskId: string; executionId: string; generation: number }[];
  execution?: { id: string; ownerId: string; generation: number };
  proposal?: { reviewerId?: string };
  receipts?: { id: string; action: string; memberId: string; at: string; late?: boolean }[];
  issue?: TeamIssue; previousIssues?: TeamIssue[];
}

export interface TaskState {
  projectKey?: string;
  memoryUse?: { id: string; scope: "global" | "project" | "agent" | "task" | "team"; source: string; version?: string | number }[];
  schemaVersion: number;
  serviceGeneration?: number;
  runtime?: {
    business: "personal" | "development" | "research" | "team";
    agentId: string; goalId: string; workflowId: string; runId: string;
    version: number; generation: number; actual: string;
  };
  assignment?: TeamAssignment;
  id: string;
  sessionId: string;
  cwd: string;
  title: string;
  source: "task" | "legacy" | "history";
  mode?: "development" | "research";
  autonomy?: {
    authority?: { level: "L0" | "L1" | "L2" | "L3" | "L4" | "L5"; uses: string[]; trust?: TaskTrust };
    plan?: { steps?: unknown[]; reason?: string; fileRetry?: unknown; pendingPublication?: unknown };
    termination?: { kind: "manual" | "verified" | "cancelled"; at: string };
    suggestion?: ResearchSuggestion;
    approvalScope?: { digest: string; batchKey?: string; risk: "R0" | "R1" | "R2" | "R3" | "R4" };
    continuation?: ResearchContinuation & {
      status: "active" | "paused" | "stopped"; reason?: string; runs?: { taskId: string }[];
    };
    origin?: { kind: "explore" | "maintenance" | "branch"; parentTaskId: string; rootTaskId: string; ordinal: number };
    jobActivities?: JobActivity[];
    modelActivities?: ModelActivity[];
    component?: import("./researchComponent").ResearchComponentSnapshot;
    result?: import("./researchComponent").ResearchResult;
    lastResult?: import("./researchComponent").ResearchResult;
    phase: "OBSERVING" | "PLANNING" | "EXECUTING" | "WAITING" | "REFLECTING" | "PAUSED" | "COMPLETED" | "FAILED";
    goal: string; reason: string; cycle: number; maxCycles: number; jobId?: string; approvalId?: string;
    decision?: ResearchDecisionState;
    skills?: string[];
    decisionModel?: TaskModelRef;
    trigger?: { receivedAt: string; signals: { hook: string; reason: string;
      event: { id: string; occurredAt: string } & ({ kind: "lifecycle"; action: "started" | "resumed" | "recovered" }
        | { kind: "files_changed"; paths: string[] } | { kind: "job_completed"; jobId: string; status: "running" | "succeeded" | "failed" | "cancelled" | "interrupted" }
        | { kind: "approval_granted"; requestId: string }
        | { kind: "pi_extension"; taskId: string; sessionId?: string; phase?: string; action: "agent_start" | "agent_settled" | "facts_changed"; paths: string[] }) }[] };
  };
  status: "running" | "waiting_input" | "waiting_approval" | "failed" | "completed" | "archived";
  phase: "understanding" | "planning" | "implementing" | "verifying" | "committing" | "done" | "unknown";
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

export type JobReviewDecision = { decision: "record"; evidence: string } | { decision: "abandon" }
  | { decision: "replan"; acceptRisk: true };

export type TaskCommand =
  | { type: "prompt"; message: string; images?: unknown[] }
  | { type: "steer"; message: string; images?: unknown[] }
  | { type: "followUp"; message: string; images?: unknown[] }
  | { type: "abort" }
  | { type: "clearQueue" }
  | { type: "getQueue" }
  | { type: "retry"; jobReview?: JobReviewDecision & { jobId: string; attemptId: string } }
  | { type: "compact"; instructions?: string }
  | { type: "fork"; entryId: string }
  | { type: "setModel"; provider: string; modelId: string }
  | { type: "setThinkingLevel"; level: string }
  | { type: "setTools"; toolNames: string[] }
  | { type: "complete" }
  | { type: "reopen" }
  | { type: "archive" };
