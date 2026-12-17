// 为外部动作分配稳定逻辑身份和独立尝试身份，保留结果凭据。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { randomUUID } from "node:crypto";

export type ActivityKind = "model" | "job" | "file" | "notification" | "tool" | "agent" | "hardware" | "remote";

export interface Activity {
  kind: ActivityKind;
  key: string;
  activityId: string;
  attemptId: string;
  attempt: number;
  status: "running" | "succeeded" | "failed" | "unknown" | "cancelled";
  startedAt: string;
  completedAt?: string;
  receipt?: string;
}

/** 调用者先核对重试权限和原作业，再在执行前保存返回的身份。 */
export function beginActivity(kind: ActivityKind, key: string, previous?: Activity): Activity {
  if (previous && (previous.kind !== kind || previous.key !== key)) throw Error("活动身份不一致");
  if (previous?.status === "running" || previous?.status === "succeeded") throw Error("该活动不允许再次启动");
  return {
    kind, key, activityId: previous?.activityId ?? randomUUID(),
    attemptId: randomUUID(), attempt: (previous?.attempt ?? 0) + 1,
    status: "running", startedAt: new Date().toISOString(),
  };
}

/** 终态只记录一次，未知结果必须先核对，回执只保留可公开的引用。 */
export function finishActivity(activity: Activity, status: Exclude<Activity["status"], "running">, receipt?: string): Activity {
  if (activity.status !== "running" && activity.status !== "unknown") return activity;
  return { ...activity, status, completedAt: new Date().toISOString(), ...(receipt ? { receipt } : {}) };
}
