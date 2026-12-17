/* 目标树与决策提案契约；估计收益和成本不属于实测事实。
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */
import type { Condition, Result } from "../types.js";
export interface Hypothesis {
  support: string;
  refute: string;
  method: string;
  stop: string;
  evidenceJobId?: string;
}
export interface Estimate {
  relation: "direct" | "indirect" | "outside" | "conflict";
  information: number;
  novelty: number;
  risk: number;
  duration: number;
}

export interface TaskNode {
  estimate?: Estimate;
  deferred?: string;
  hypothesis?: Hypothesis;
  presentation?: import("./presentation.js").NodePresentation;
  id: string;
  parent: string;
  objective: string;
  kind: "group" | "explore" | "execute";
  priority: number;
  confidence: number;
  cost: number;
  expected_gain: number;
  status: "pending" | "running" | "succeeded" | "failed" | "blocked";
  attempts: number;
  fingerprint?: string;
  jobId?: string;
  result?: Result;
  reflection?: string;
  relevance?: import("../relevance/types.js").NodeRelevance;
  report?: import("../components.js").ResearchSnapshot;
}
export interface Trial {
  fingerprint?: string;
  jobId: string;
  nodeId: string;
  criterion: Condition;
  inputVersion: string;
  actual?: number;
  passed: boolean;
  progress: string[];
}

export interface Experiments {
  rounds: Trial[];
  best: Trial[];
  stalled: number;
}

export interface GoalBrief {
  constraints?: string;
  invariants?: string;
  prohibited?: string;
  preferences?: string;
  deliverables?: string;
}

export interface Mission {
  id: "mission";
  objective: string;
  condition?: Condition;
  brief?: GoalBrief;
  review?: "pending" | "confirmed";
  proposedCondition?: Condition;
  confirmedAt?: string;
  presentation?: import("./presentation.js").NodePresentation;
  relevance?: import("../relevance/types.js").NodeRelevance;
}

export interface DecisionState {
  exploration?: { limit: number; spent: number };
  experiments?: Experiments;
  acceptance?: import("../acceptance.js").Acceptance;
  assessment?: import("../acceptance.js").Assessment;
  mission: Mission;
  nodes: TaskNode[];
  horizon: string[];
  selectedId?: string;
  budget: { limit: number; spent: number };
  reason: string;
}
export interface Candidate {
  estimate?: Estimate;
  hypothesis?: Hypothesis;
  presentation?: import("./presentation.js").NodePresentation;
  key: string;
  parent: string;
  objective: string;
  kind: TaskNode["kind"];
  confidence: number;
  cost: number;
  expected_gain: number;
}
export interface DecisionProposal {
  decision: "select" | "wait" | "ask" | "stop" | "complete";
  reason: string;
  candidates: Candidate[];
  mission_presentation?: import("./presentation.js").NodePresentation;
  relations?: import("./relations.js").RelationMove[];
  mission_condition?: Condition;
  observe_paths: string[];
}
