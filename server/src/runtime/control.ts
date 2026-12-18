// 保留控制命令与原活动标识，区分已请求、已停止和实际仍待核对的回执。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { randomUUID } from "node:crypto";
import type { Activity } from "./activity.js";

interface Subject {
  id: string;
  autonomy?: { phase: string; modelActivities?: Activity[]; jobActivities?: Activity[] };
  workflow?: { paused?: boolean; activities?: Activity[] };
}

export interface Target {
  scope: "global" | "task" | "agent" | "activity";
  activityId?: string;
  agentId?: string;
  taskId?: string;
}

export interface Control extends Target {
  id: string;
  action: keyof typeof actions;
  requestedAt: string;
  status: "requesting" | "stopped" | "unknown" | "released";
  endedAt?: string;
  summary: string;
}

interface Flight {
  taskId: string;
  activityId: string;
  kind: Activity["kind"];
  status: "running" | "unknown" | "stopped";
}

export interface ControlRecord {
  generation: number;
  control: Control;
  inFlight: Flight[];
  tasks: string[];
}

export function activities(task: Subject) {
  return [...task.autonomy?.modelActivities ?? [], ...task.autonomy?.jobActivities ?? [], ...task.workflow?.activities ?? []];
}

function flights(task: Subject): Flight[] {
  return activities(task).filter(item => item.status === "running").map(item => ({
    taskId: task.id, activityId: item.activityId, kind: item.kind, status: "running",
  }));
}

export function scopeKey(target: Target) {
  if (target.agentId) return "agent:" + target.agentId;
  return target.taskId ? "task:" + target.taskId : "global";
}

const actions = { emergency: "紧停", takeover: "人工接管", disable: "停用", pause: "暂停", cancel: "取消" };

export function stopAction(input: unknown): input is Control["action"] {
  return typeof input === "string" && Object.hasOwn(actions, input);
}

export function sameTarget(current: Target, requested: Target) {
  return current.scope === requested.scope && current.activityId === requested.activityId
    && current.agentId === requested.agentId && current.taskId === requested.taskId;
}

export function requestStop(target: Target, action: Control["action"], tasks: Subject[], generation: number): ControlRecord {
  return {
    generation, control: {
      id: randomUUID(), ...target, action, requestedAt: new Date().toISOString(),
      status: "requesting", summary: "已请求" + actions[action] + "，正在核对在途动作",
    },
    inFlight: tasks.flatMap(flights), tasks: tasks.filter(task => task.autonomy?.phase !== "PAUSED" && !task.workflow?.paused).map(task => task.id),
  };
}

function outcome(row: Flight, task?: Subject): Flight {
  const latest = task && activities(task).reverse().find(item => item.activityId === row.activityId);
  const missing = !latest || latest.status === "running" || latest.status === "unknown";
  return { ...row, status: missing ? "unknown" : "stopped" };
}

export function reconcile(record: ControlRecord, tasks: Subject[], failed: boolean): ControlRecord {
  const indexed = new Map(tasks.map(task => [task.id, task]));
  const inFlight = record.inFlight.map(row => outcome(row, indexed.get(row.taskId)));
  const unknown = failed || inFlight.some(row => row.status === "unknown");
  const cancelled = record.control.action === "cancel";
  return {
    ...record, inFlight, control: {
      ...record.control, ...(cancelled && !record.control.taskId ? { endedAt: new Date().toISOString() } : {}),
      status: unknown ? "unknown" : "stopped",
      summary: unknown ? "已阻止新增动作，原请求结果未知，请核对外部回执" : cancelled ? "原任务已取消，结果不计为达标" : "已停止，原任务记录保留",
    },
  };
}
