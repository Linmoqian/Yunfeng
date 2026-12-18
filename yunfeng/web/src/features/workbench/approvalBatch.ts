// 同一授权范围的待确认请求只共用核对入口，每项仍提交原任务和审批身份。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { loadCurrentTask, resolveIntervention, type TaskState } from "../../services/taskService";
import { pending } from "./hooks/watchWorkspace";
import type { ApprovalInfo } from "./components/ConversationLog";

export interface Review { task: TaskState; request: ApprovalInfo }

function batchKey(task: TaskState) {
  const scope = task.autonomy?.approvalScope;
  const id = task.autonomy?.approvalId;
  if (task.runtime?.business !== "research" || task.status !== "waiting_approval") return;
  if (!id || !task.pendingApprovalIds.includes(id) || !scope?.digest) return;
  if (["R0", "R1", "R2"].includes(scope.risk) && scope.batchKey?.trim()) return scope.batchKey;
}

export function batches(tasks: TaskState[]) {
  const groups = new Map<string, TaskState[]>();
  for (const task of tasks) {
    const key = batchKey(task);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(task);
  }
  return [...groups.values()].filter(rows => rows.length > 1);
}

async function read(item: TaskState, signal: AbortSignal): Promise<Review> {
  const task = await loadCurrentTask(item, signal);
  if (!sameApproval(item, task)) throw Error("授权范围或任务已变更");
  const rows = await pending(task, signal);
  const request = rows.find(row => row.requestId === item.autonomy?.approvalId && row.kind === "confirm");
  if (!request?.message) throw Error("请在原任务单独核对");
  return { task, request };
}

function sameApproval(item: TaskState, task: TaskState) {
  const key = batchKey(task);
  if (!key || key !== batchKey(item) || task.runtime?.version !== item.runtime?.version) return false;
  if (task.autonomy?.approvalId !== item.autonomy?.approvalId) return false;
  const now = task.autonomy?.approvalScope;
  const before = item.autonomy?.approvalScope;
  return now?.digest === before?.digest && now?.risk === before?.risk;
}

export async function reviewRequests(items: TaskState[], signal: AbortSignal) {
  const reviews: Review[] = [];
  for (const item of items) reviews.push(await read(item, signal));
  return reviews;
}

export async function decide(reviews: Review[], decision: "approve" | "reject", signal: AbortSignal) {
  const failed: string[] = [];
  for (const { task, request } of reviews) {
    if (signal.aborted) break;
    try {
      const current = await read(task, signal);
      if (signal.aborted || task.serviceGeneration !== current.task.serviceGeneration
        || JSON.stringify(current.request) !== JSON.stringify(request)) throw Error("请求已变化");
      await resolveIntervention(current.task, request.requestId, decision);
    } catch { failed.push(task.title); }
  }
  return failed;
}
