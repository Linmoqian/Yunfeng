// 从本机按任务、授权和检查点版本撤销科研信任，只中断正在使用该授权的作业。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { json } from "../routes.js";
import { getResearchService, publicResearchTask } from "../research/service.js";
import { getTaskContext } from "./task-context.js";

function invalid(body: Record<string, unknown>) {
  return body?.action !== "revoke" || Object.keys(body).length !== 4 || typeof body.taskId !== "string"
    || typeof body.trustId !== "string" || !Number.isSafeInteger(body.expectedVersion);
}

export async function authorityRequest(body: Record<string, unknown>) {
  if (invalid(body)) {
    return json({ error: { code: "invalid_authority", message: "请指定任务、信任编号与版本", retryable: false } }, 400);
  }
  const { store, hub } = getTaskContext();
  const task = store.get(String(body.taskId));
  const grant = task?.autonomy?.authority?.trust;
  if (!task || !grant || grant.id !== body.trustId || grant.revokedAt || task.runtime?.version !== body.expectedVersion) {
    return json({ error: { code: "authority_conflict", message: "授权或版本已变化，请刷新任务", retryable: false } }, 409);
  }
  const revokedAt = new Date().toISOString();
  store.update(task.id, current => { current.autonomy!.authority!.trust!.revokedAt = revokedAt; });
  if (task.autonomy?.jobId === grant.jobId && !task.autonomy.result) {
    await getResearchService().pause(task.id, "任务信任已撤销，请核对在途作业");
  }
  await hub.emit(task.id, "task_updated", publicResearchTask(task));
  return json({ revokedAt, version: task.runtime?.version });
}
