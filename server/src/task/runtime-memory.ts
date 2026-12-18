// 在本机管理入口按已登记的任务解析记忆范围。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { setImmediate as yieldToTasks } from "node:timers/promises";
import { getMemoryContext, memoryPlugin } from "../plugins/memory/index.js";
import { digest } from "../research/job-activities.js";
import { json, type RouteResult } from "../routes.js";
import { checkFields, experience, field, future, localAccess, type MemoryAccess, MemoryDenied, record } from "../runtime/memory.js";
import { getTaskContext } from "./task-context.js";

function handle(access: MemoryAccess, body: Record<string, unknown>) {
  const { scoped } = getMemoryContext().store;
  if (body.action === "record") {
    const note = record(access, body);
    if (body.workflowTaskId !== undefined) {
      if (note.claim !== "commitment") throw new MemoryDenied();
      note.workflow = commitment(access, field(body.workflowTaskId));
    }
    return { item: scoped.add(access, note) };
  }
  if (body.action === "search") {
    checkFields(body, ["query", "purpose"]);
    return { items: scoped.search(access, field(body.query), body.purpose) };
  }
  if (body.action === "capture" || body.action === "verify") return evidence(access, body);
  if (body.action === "share") return share(access, body);
  return change(access, body);
}

function commitment(access: MemoryAccess, taskId: string) {
  const task = getTaskContext().store.get(taskId);
  const flow = task?.workflow;
  if (!task || localAccess(task)?.writer !== access.writer || task.status !== "waiting_input") throw new MemoryDenied(409);
  if (!flow?.armed || flow.paused || flow.trigger?.kind !== "time") throw new MemoryDenied(409);
  return { taskId, at: future(flow.trigger.at) };
}

function change(access: MemoryAccess, body: Record<string, unknown>) {
  const { scoped } = getMemoryContext().store;
  if (body.action === "confirm" || body.action === "archive" || body.action === "forget") {
    checkFields(body, ["id", "expectedVersion"]);
    return { item: scoped.change(access, field(body.id), body.expectedVersion, body.action) };
  }
  if (body.action === "link") {
    checkFields(body, ["id", "expectedVersion", "relation", "targetId"]);
    if (body.relation !== "correlates") throw new MemoryDenied();
    return { item: scoped.link(access, field(body.id), body.expectedVersion, field(body.targetId)) };
  }
  if (body.action === "resolve") {
    checkFields(body, ["id", "expectedVersion", "replaces", "replacedVersion"]);
    return { item: scoped.resolve(access, field(body.id), body.expectedVersion, field(body.replaces), body.replacedVersion) };
  }
  throw new MemoryDenied();
}

function evidence(access: MemoryAccess, body: Record<string, unknown>) {
  const capture = body.action === "capture";
  checkFields(body, capture ? ["jobId", "scope"] : ["jobId", "id", "expectedVersion"]);
  const jobId = field(body.jobId);
  const state = getTaskContext().store.get(access.taskId)?.autonomy;
  const job = state?.jobActivities?.find(j => j.kind === "job" && j.jobId === jobId);
  const node = state?.decision?.nodes.find(n => n.jobId === jobId);
  const result = state?.lastResult?.job_id === jobId ? state.lastResult : node?.result;
  if (!state || !result?.evaluation || job?.status !== "succeeded") throw new MemoryDenied(409);
  const receipt = digest(JSON.stringify(result));
  if (result.job_id !== jobId || job.receipt !== receipt) throw new MemoryDenied(409);
  const proof = { jobId, receipt, passed: result.evaluation.passed };
  const { scoped } = getMemoryContext().store;
  if (capture) return { item: scoped.add(access, experience(access, body.scope, state.goal, proof)) };
  return { item: scoped.verify(access, field(body.id), body.expectedVersion, proof) };
}

function share(access: MemoryAccess, body: Record<string, unknown>) {
  checkFields(body, ["id", "expectedVersion", "destinationTaskId", "purpose", "expiresAt"]);
  const destination = getTaskContext().store.get(field(body.destinationTaskId));
  const target = destination && localAccess(destination)?.keys.project;
  if (body.purpose !== "method" || !target || target === access.keys.project) throw new MemoryDenied();
  const { scoped } = getMemoryContext().store;
  return { grant: scoped.share(access, field(body.id), body.expectedVersion, target, future(body.expiresAt)) };
}

async function compact(access: MemoryAccess) {
  await yieldToTasks();
  const { scoped } = getMemoryContext().store;
  return scoped.compact(access, () => getTaskContext().store.findAll().some(task => task.status === "running"));
}

async function local(body: Record<string, unknown>) {
  const task = getTaskContext().store.get(field(body?.taskId));
  const access = task && localAccess(task);
  if (!access) throw new MemoryDenied(403);
  if (body.action === "compact") {
    checkFields(body, []);
    return compact(access);
  }
  const result = handle(access, body);
  if (body.action === "record") {
    void compact(access).catch(() => console.warn("[memory] 到期记忆整理已推迟"));
  }
  return result;
}

async function dispatch(body: Record<string, unknown>) {
  if (body?.request === undefined) return local(body);
  const { verifyTeamMember } = await import("./runtime-team.js");
  const member = await verifyTeamMember(body);
  if (!member) throw new MemoryDenied(403);
  const request = body.request as Record<string, unknown>;
  const action = field(request.action);
  const writable = ["memory.record", "memory.archive", "memory.forget"];
  if (action !== "memory.search" && !(writable.includes(action) && member.canWrite)) throw new MemoryDenied(403);
  const access = {
    keys: { team: "team:" + member.teamId }, writer: member.memberId, taskId: field(request.taskId),
  };
  return handle(access, { ...request, action: action.slice("memory.".length) });
}

export async function memoryRequest(method: string, body: Record<string, unknown>): Promise<RouteResult> {
  try {
    if (!memoryPlugin.enabled) throw new MemoryDenied(404);
    if (method === "GET") return json({ retrieval: "local" });
    if (method !== "POST") throw new MemoryDenied();
    return json(await dispatch(body));
  } catch (error) {
    if (!(error instanceof MemoryDenied)) throw error;
    return json({ error: { code: "memory_denied", message: error.message, retryable: false } }, error.status);
  }
}
