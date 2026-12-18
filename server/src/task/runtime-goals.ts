// 在原目标版本下确认验收条件，保留草案并从观察阶段恢复。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { json, jsonError } from "../routes.js";
import { controlBlock } from "../runtime/storage/control.js";
import { projectPath } from "../research/project.js";
import { condition } from "../research/validation.js";
import { getResearchService } from "../research/service.js";
import { getTaskContext } from "./task-context.js";
import type { TaskState } from "./types.js";

type Input = Record<string, unknown>;

function pending(task: TaskState, expected: unknown) {
  return task.autonomy?.decision?.mission.review === "pending"
    && task.autonomy.phase === "PAUSED" && task.status === "waiting_input"
    && task.runtime?.version === expected && Number.isSafeInteger(expected);
}

function conflict() {
  return json({ error: { code: "goal_changed", message: "目标或版本已变化，请重新核对" } }, 409);
}

async function confirm(task: TaskState, input: Input) {
  if (!pending(task, input.expectedVersion)) return conflict();
  const { store } = getTaskContext();
  let rule: ReturnType<typeof condition>;
  try {
    rule = condition(input.condition);
    await projectPath(task.cwd, rule.path);
  } catch {
    return json({ error: { code: "invalid_goal", message: "请核对项目内的文件路径或验收条件" } }, 400);
  }
  if (!pending(task, input.expectedVersion) || controlBlock(store.checkpoints, task)) return conflict();
  store.update(task.id, current => {
    const mission = current.autonomy!.decision!.mission;
    mission.condition = rule;
    mission.review = "confirmed";
    mission.confirmedAt = new Date().toISOString();
  });
  await getResearchService().returnControl(task.id);
  return json({ ok: true });
}

async function activate(id: string, version: number) {
  try {
    const taskId = await getResearchService().activate(id, version);
    return taskId ? json({ ok: true, taskId }) : conflict();
  } catch { return conflict(); }
}

export async function goalRequest(body: Input) {
  if (typeof body?.taskId !== "string") return jsonError("缺少任务标识", 400);
  const task = getTaskContext().store.get(body.taskId);
  if (!task?.autonomy) return jsonError("科研任务不存在", 404);
  if (body.action === "confirm") return confirm(task, body);
  if (typeof body.action !== "string" || typeof body.expectedVersion !== "number") return conflict();
  if (["pause", "resume", "stop"].includes(body.action)) {
    const status = await getResearchService().continuation(task.id, body.expectedVersion, body.action);
    return status ? json({ ok: true, status }) : conflict();
  }
  if (body.action === "activate") return activate(task.id, body.expectedVersion);
  return jsonError("未知目标操作", 400);
}
