// 工作流仅处理自身控制命令，工作台可只读查询消息队列。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { resumeWorkflow, disableWorkflow, pauseWorkflow } from "./personal-workflow.js";
import { apiError, type TaskState } from "./types.js";
import { json } from "../routes.js";

export async function workflowCommand(state: TaskState, type: unknown) {
  if (type === "getQueue") return json({ ok: true, result: { steering: [], followUp: [] } });
  if (type === "pauseWorkflow" && pauseWorkflow(state)) return json({ ok: true });
  if (type === "disableWorkflow" && disableWorkflow(state)) return json({ ok: true });
  if (type === "resumeWorkflow" || type === "startWorkflow") {
    if (await resumeWorkflow(state, type === "startWorkflow")) return json({ ok: true });
  }
  return json({ error: apiError("workflow_conflict", "操作不适用于当前工作流", { status: 409 }) }, 409);
}
