// 仅投影移动任务列表、详情和事件需要的公开状态与回执，不下发执行配置或材料。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
type Row = Record<string, unknown>;

const fields = [
  "schemaVersion", "id", "sessionId", "cwd", "title", "source", "mode", "status", "phase", "currentAction",
  "attentionReason", "model", "thinkingLevel", "activeToolNames", "pendingApprovalIds", "createdAt", "updatedAt",
  "completedAt", "archivedAt", "lastEventSeq",
];

function pick(row: Row, keys: string[]) {
  return Object.fromEntries(keys.map(key => [key, row[key]]));
}

function rows(value: unknown): Row[] {
  if (!Array.isArray(value)) return [];
  return value.filter(row => !!row && typeof row === "object");
}

function activity(row: Row) {
  return pick(row, ["kind", "activityId", "attempt", "status", "startedAt", "completedAt", "receipt"]);
}

function evidence(task: Row) {
  const workflow = task.workflow as Row | undefined;
  const research = task.autonomy as Row | undefined;
  const assignment = task.assignment as Row | undefined;
  const trigger = workflow?.trigger as Row | undefined;
  const decision = research?.decision as Row | undefined;
  const activities = [
    ...rows(workflow?.activities), ...rows(research?.jobActivities), ...rows(research?.modelActivities),
  ].map(activity);
  return {
    trigger: trigger?.kind, cycle: research?.cycle, phase: research?.phase, nodeId: decision?.selectedId,
    planVersion: research?.planVersion, assignmentStatus: assignment?.status,
    receipts: rows(assignment?.receipts).slice(-5).map(item => pick(item, ["id", "action", "at", "late"])),
    activities: activities.sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt))).slice(-5),
  };
}

export function mobileTask(task: Row) {
  const output = pick(task, fields);
  if (!task.runtime || typeof task.runtime !== "object") return output;
  output.runtime = pick(task.runtime as Row, [
    "schemaVersion", "business", "workflowId", "goalId", "runId", "agentId", "actual", "desired", "generation", "version",
  ]);
  output.summary = evidence(task);
  return output;
}
