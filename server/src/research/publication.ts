// 科研整体验收与部分发布失败后的原报告核对。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { MODEL_TIMEOUT_MS } from "../runtime/budget-meter.js";
import { assess } from "./acceptance.js";
import { createHash } from "node:crypto";
import type { TaskState } from "../task/types.js";
import type { Plan, ResearchCheckpoint, State } from "./types.js";
import type { DecisionState } from "./decision/types.js";
import type { Reasoner } from "./reasoner.js";
import { evaluate, readProjectText } from "./project.js";
import { parsePlan } from "./validation.js";

const pause = (reason: string): Plan => ({ decision: "pause", reason, steps: [] });
const digest = async (cwd: string, source: string) =>
  createHash("sha256").update(await readProjectText(cwd, source)).digest("hex");

function failedPublication(state: ResearchCheckpoint, source: string) {
  const plan = state.plan;
  const step = plan?.steps.at(-1);
  if (!plan?.node_id || step?.action !== "update_component" || step.patch.source !== source) return;
  const last = state.lastResult!;
  const operation = state.jobActivities?.find(row => row.jobId === last.job_id && row.stepIndex === plan.steps.length - 1);
  if (last.status === "failed" && operation?.status === "failed") return { nodeId: plan.node_id, jobId: last.job_id, source };
}

/** 文件指标、最近作业和节点验收分别核实，失败的交付不能被空步骤验收覆盖。 */
export async function missionResult(task: TaskState, tree: DecisionState): Promise<Plan | undefined> {
  if (tree.acceptance) {
    tree.mission.condition = { kind: "file_exists", path: tree.acceptance.report };
    tree.assessment = await assess(task.cwd, tree.acceptance, tree.assessment);
    if (tree.assessment.status !== "met") return;
  }
  const condition = tree.mission.condition;
  if (!condition || !(await evaluate(task.cwd, condition)).passed) return;
  const state = task.autonomy!;
  const last = state.lastResult;
  if (last && (last.status !== "succeeded" || !last.evaluation?.passed)) {
    const hold = pause("目标指标已达到，但最近作业未通过。请核对原报告和未交付步骤，避免重复执行。");
    const pending = failedPublication(state, condition.path);
    if (pending) hold.pendingPublication = { ...pending, digest: await digest(task.cwd, pending.source) };
    return hold;
  }
  tree.horizon = [];
  delete tree.selectedId;
  tree.reason = "长期目标实测验收已通过";
  return { decision: "complete", reason: tree.reason, steps: [], success_condition: condition, mission_complete: true };
}

/** 报告内容只在本地解析。为展示修复提供同一版本的数值字段名。 */
async function reportMetrics(cwd: string, pending: NonNullable<Plan["pendingPublication"]>) {
  try {
    const text = await readProjectText(cwd, pending.source);
    if (createHash("sha256").update(text).digest("hex") !== pending.digest) return;
    return Object.entries(JSON.parse(text)).filter(([key, value]) =>
      typeof value === "number" && /^[\p{L}\d_-]{1,64}$/u.test(key)).slice(0, 12).map(([key]) => key);
  } catch { return; }
}

/** 仅在人工继续后重新请求展示字段，步骤、原作业和报告摘要由服务端限制。 */
export async function republish(task: TaskState, state: State, reason: Reasoner, signal: AbortSignal): Promise<Plan> {
  const { decision, lastResult, plan } = task.autonomy!;
  const pending = plan!.pendingPublication!;
  const node = decision?.nodes.find(row => row.id === pending.nodeId);
  if (node?.jobId !== pending.jobId || lastResult?.job_id !== pending.jobId || node.status !== "failed") {
    return pause("原作业已变化，需重新核对");
  }
  const fields = await reportMetrics(task.cwd, pending);
  if (!fields) return pause("报告内容已变化或无法解析，需重新核对");
  const response = await reason("plan", {
    goal: "仅用一次 update_component 修复原报告的展示字段，禁止重新运行实验。",
    mission: { condition: decision!.mission.condition, brief: decision!.mission.brief },
    source: pending.source, version: "sha256:" + pending.digest, fields,
    constraints: state.constraints.filter(line => line.startsWith("工程师补充：")),
  }, AbortSignal.any([signal, AbortSignal.timeout(MODEL_TIMEOUT_MS)]));
  const next = parsePlan(response);
  const [step] = next.steps;
  if (next.steps.length !== 1 || step.action !== "update_component" || step.patch.source !== pending.source) {
    return pause("仅可补发原报告，未执行其他操作，请核对");
  }
  return { ...next, pendingPublication: pending, node_id: node.id, success_condition: decision!.mission.condition };
}
