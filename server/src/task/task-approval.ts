// 在真实任务及审批标识范围内处理科研和个人工作流的授权。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { json } from "../routes.js";
import { getResearchService } from "../research/service.js";
import { approveWorkflow } from "./personal-workflow.js";
import { resolveBudgetApproval } from "./runtime-budget-approval.js";
import { apiError, type TaskState } from "./types.js";

export async function resolveTaskApproval(
  task: TaskState, requestId: string, approved: boolean, body: Record<string, unknown>,
) {
  const budget = task.autonomy?.budget?.pending;
  if (budget?.requestId === requestId) return resolveBudgetApproval(task, budget, approved, body);
  if (task.workflow) {
    const ok = await approveWorkflow(task, requestId, approved, body.value);
    return ok ? json({ ok }) : json({ error: apiError("invalid_approval", "审批已失效或选择无效") }, 409);
  }
  const ok = await getResearchService().resolve(task.id, requestId, approved, body.trust);
  if (ok) return json({ ok });
  if (body.trust !== undefined) return json({ error: apiError("invalid_approval", "任务信任已失效或范围不匹配") }, 409);
  return json({ error: apiError("intervention_not_found", "科研授权已失效") }, 404);
}
