/* 节点周围的凝练事实：只绑定当前作业，指标和结论保留原始来源。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import type { ResearchDecisionState, TaskState } from "../../services/taskService";
import type { ResearchComponentSnapshot, ResearchResult } from "../../services/researchComponent";

type DecisionNode = ResearchDecisionState["nodes"][number];
const branchLabels = {
  running: { label: "当前进行中", tone: "accent", status: "running" },
  incomplete: { label: "未完成", tone: "neutral", status: "incomplete" },
  completed: { label: "已完成", tone: "success", status: "completed" },
} as const;
const acceptanceLabels = {
  checking: { label: "验收中", tone: "accent", status: "checking" },
  retrying: { label: "正在重新验收", tone: "accent", status: "retrying" },
  passed: { label: "验收通过", tone: "success", status: "passed" },
  failed: { label: "验收失败", tone: "danger", status: "failed" },
} as const;

export interface NodeInfo {
  branch: (typeof branchLabels)[keyof typeof branchLabels];
  acceptance?: (typeof acceptanceLabels)[keyof typeof acceptanceLabels];
  status: string; passed?: boolean;
  relevance?: import("../../services/taskService").NodeRelevance;
  progress?: string;
  metrics: string[];
  conclusion?: string;
}
const number = (value: number) => value.toLocaleString("zh-CN", { maximumSignificantDigits: 5 });

/** 保存的节点报告与当前快照都需匹配该节点的作业身份。 */
export function researchNodeEvidence(task: TaskState, node: DecisionNode): { report?: ResearchComponentSnapshot; result?: ResearchResult } {
  if (!node.jobId) return {};
  const state = task.autonomy;
  const saved = node.report?.state.jobId === node.jobId ? node.report : undefined;
  const current = state?.component?.state.jobId === node.jobId ? state.component : undefined;
  const report = current && (!saved || current.revision > saved.revision) ? current : saved;
  const result = [node.result, state?.result, report?.result, state?.lastResult]
    .find((candidate) => candidate && candidate.job_id === node.jobId && candidate.status !== "running");
  return { report, result };
}

function executionState(task: TaskState, node: DecisionNode, result?: ResearchResult) {
  if (result) return result.status === "succeeded" ? "completed" : "incomplete";
  if (node.status === "succeeded") return "completed";
  const runtime = task.autonomy;
  const live = runtime?.phase === "WAITING" || runtime?.phase === "EXECUTING";
  return live && node.status === "running" && node.jobId && node.jobId === runtime.jobId ? "running" : "incomplete";
}

function groupMembers(nodes: DecisionNode[], group: string): DecisionNode[] {
  if (group === "mission") return nodes.filter((item) => item.kind !== "group");
  const members: DecisionNode[] = [];
  const visited = new Set([group]);
  function collect(parent: string) {
    for (const node of nodes) {
      if (node.parent !== parent || visited.has(node.id)) continue;
      visited.add(node.id);
      if (node.kind !== "group") members.push(node);
      collect(node.id);
    }
  }
  collect(group);
  return members;
}

export function researchNodeInfo(task: TaskState, id: string, acceptingJobId?: string): NodeInfo {
  const state = task.autonomy;
  const nodes = state?.decision?.nodes ?? [];
  const node = nodes.find((item) => item.id === id);
  if (!node || node.kind === "group") {
    const members = groupMembers(nodes, id);
    const states = members.map((item) => executionState(task, item, researchNodeEvidence(task, item).result));
    const completed = states.filter((value) => value === "completed").length;
    const branch = branchLabels[
      (id === "mission" ? state?.phase === "COMPLETED" : members.length > 0 && completed === members.length) ? "completed"
        : states.includes("running") ? "running" : "incomplete"
    ];
    return { branch, status: id === "mission" ? branch.status === "completed" ? branch.label : "研究目标" : "目标分组", metrics: [], relevance: id === "mission" ? state?.decision?.mission.relevance : node?.relevance,
      ...(members.length ? { progress: `完成 ${completed}/${members.length}` } : {}) };
  }
  const { report, result } = researchNodeEvidence(task, node);
  const branch = branchLabels[executionState(task, node, result)];
  // 历史作业缺少条件时也返回布尔值，但没有执行验收。
  const passed = result?.evaluation?.reason === "缺少验收条件" ? undefined : result?.evaluation?.passed;
  const accepting = branch.status === "running" && acceptingJobId === node.jobId;
  const previous = node.result?.evaluation;
  const retrying = node.attempts > 1 && node.result?.job_id !== node.jobId && previous && previous.reason !== "缺少验收条件";
  const acceptance = passed === undefined
    ? accepting ? acceptanceLabels[retrying ? "retrying" : "checking"] : undefined
    : acceptanceLabels[passed ? "passed" : "failed"];
  const view = report?.state;
  const progress = view?.progress;
  return { branch, acceptance, relevance: node.relevance, status: acceptance?.label ?? branch.label, passed,
    ...(progress ? { progress: `${progress.label} ${number(progress.current)}${progress.total === undefined ? "" : `/${number(progress.total)}`}${progress.unit ?? ""}` } : {}),
    metrics: (view?.metrics ?? []).slice(0, 2).map((item) => `${item.label} ${number(item.value)}${item.unit ? ` ${item.unit}` : ""}`),
    conclusion: view?.conclusion?.summary ?? node.reflection };
}
