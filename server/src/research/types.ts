/* 科研自治核心契约与可恢复检查点。
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */
export interface Fact { key: string; value: unknown; timestamp: string; source: string }
export interface State { facts: Fact[]; events: unknown[]; constraints: string[]; memory: unknown[] }
export type Step = { action: "focus_component"; component: "research-graph"; target: string }
  | { action: "hardware"; id: string; digest: string }
  | { action: "read_file"; path: string; start_line?: number; line_count?: number }
  | { action: "patch_file"; path: string; old_text: string; new_text: string }
  | { action: "read_horizon"; domain: import("./horizon.js").HorizonDomain; query?: string; path?: string }
  | { action: "write_file"; path: string; content: string }
  | { action: "run_command"; program: string; args: string[] }
  | { action: "update_component"; component: "research"; patch: import("./components.js").ResearchPatch };
export type Condition = { kind: "file_exists"; path: string }
  | { kind: "metric"; path: string; key: string; operator: ">" | ">=" | "<" | "<=" | "=="; value: number };
export interface Plan {
  decision: "act" | "wait" | "complete" | "pause";
  reason: string;
  steps: Step[];
  success_condition?: Condition;
  observe_paths?: string[];
  /** 由服务端决策层绑定，模型不能自行声明长期目标完成。 */
  node_id?: string;
  mission_complete?: boolean;
  /** 仅由服务端在核对原文件活动后为补交申请绑定。 */
  fileRetry?: import("./file-retry.js").FileRetry;
  /** 仅由服务端绑定待发布原报告及其关联节点。 */
  pendingPublication?: { jobId: string; source: string; digest: string; nodeId: string };
}
export interface Result {
  job_id: string;
  status: "running" | "succeeded" | "failed" | "cancelled" | "interrupted";
  output?: string;
  evaluation?: { passed: boolean; actual?: unknown; reason: string };
  completedAt?: string;
}
export interface FollowProposal {
  objective: string;
  value: string;
  condition: Condition;
  cost: number;
}

export interface GoalOrigin {
  kind: "explore" | "maintenance" | "branch";
  artifact?: string;
  folderId?: string;
  deviation?: string;
  parentTaskId: string;
  rootTaskId: string;
  ordinal: number;
  key: string;
}

export interface Continuation {
  mode: "explore" | "suggest" | "maintain";
  status: "active" | "paused" | "stopped";
  reason?: string;
  runs?: { taskId: string; status: string; spent: number; deviation: string }[];
  directory: string;
  expiresAt: string;
  maxRuns: number;
  perRun: { maxCycles: number; decisionBudget: number; requests: number; experiments: number };
}

export interface Learning {
  next_goal?: FollowProposal;
  summary: string;
  knowledge_update: { key: string; value: string }[];
  next_question: string;
}
/** 每个阶段只交换结构化结果，执行完成由外层事件唤醒。 */
export interface AgentCore {
  readonly decision?: import("./decision/types.js").DecisionState;
  observe(): Promise<State>;
  plan(state: State): Promise<Plan>;
  execute(plan: Plan): Promise<Result>;
  reflect(result: Result): Promise<Learning>;
}
export type ResearchPhase = "OBSERVING" | "PLANNING" | "EXECUTING" | "WAITING" | "REFLECTING" | "PAUSED" | "COMPLETED" | "FAILED";
export interface ResearchCheckpoint {
  branches?: import("./branches.js").BranchBatch;
  continuation?: Continuation;
  origin?: GoalOrigin;
  suggestion?: FollowProposal & {
    at: string;
    source: string;
    evidenceJobId: string;
    reason?: string;
    activatedTaskId?: string;
  };
  termination?: { kind: "manual" | "verified" | "cancelled"; at: string };
  priorTerminations?: NonNullable<ResearchCheckpoint["termination"]>[];
  authority?: import("./authority.js").Authority;
  revisions?: import("./revisions.js").GoalRevision[];
  budget?: import("../runtime/budget.js").BudgetPolicy;
  schemaVersion: 1;
  goal: string;
  /** 科学家后续追加的约束或引导，保留已有目标树而不重置总目标。 */
  guidance?: string[];
  phase: ResearchPhase;
  cycle: number;
  maxCycles: number;
  reason: string;
  plan?: Plan;
  planVersion?: number;
  observation?: State;
  result?: Result;
  lastResult?: Result;
  learning?: Learning;
  jobId?: string;
  component?: import("./components.js").ResearchSnapshot;
  approvalId?: string;
  approvalScope?: import("./risk.js").ApprovalScope;
  authorizedPlan?: string;
  decision?: import("./decision/types.js").DecisionState;
  /** 显式选择的 skill 名称；省略时保持无 skill 的旧任务行为。 */
  skills?: string[];
  skillPins?: import("./skill-guard.js").SkillPin[];
  interruptedPhase?: ResearchPhase;
  inferenceCache?: import("./inference.js").InferenceCache;
  jobActivities?: import("./job-activities.js").JobActivity[];
  modelActivities?: import("./inference.js").ModelActivity[];
  decisionModel?: import("../task/types.js").TaskModelRef;
  trigger?: { signals: import("./hooks/types.js").HookSignal[]; receivedAt: string };
  permissions: { commands: { program: string; args: string[] }[]; writeRoots: string[] };
}
