// 定义并校验个人工作流输入，供任务状态与执行业务共同复用。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import type { Activity } from "../runtime/activity.js";
import { signalTrigger, validDeadline, type SignalTrigger } from "../runtime/signals.js";

export type Verification = { kind: "verify"; path: string; sha256: string };
type Missed = Verification | { kind: "skip" | "coalesce" | "review" } | { kind: "catchup"; maxDelayMs: number };
export type TimeTrigger = { kind: "time"; at: string; missed?: Missed };

function missedPolicy(policy: Missed): Missed {
  if (policy?.kind === "skip" || policy?.kind === "coalesce" || policy?.kind === "review") return { kind: policy.kind };
  if (policy?.kind === "catchup" && Number.isSafeInteger(policy.maxDelayMs) && policy.maxDelayMs > 0) {
    return { kind: "catchup", maxDelayMs: policy.maxDelayMs };
  }
  if (policy?.kind === "verify" && typeof policy.path === "string" && /^[0-9a-f]{64}$/.test(policy.sha256)) {
    return { kind: policy.kind, path: policy.path, sha256: policy.sha256 };
  }
  throw Error("无效的漏触发策略");
}

export function timeTrigger({ at, missed }: TimeTrigger): TimeTrigger {
  if (!validDeadline(at)) throw Error("需要带时区的计划时间");
  return { kind: "time", at, missed: missed === undefined ? undefined : missedPolicy(missed) };
}

type Item = { id: string; path: string; contains: string };
type Step = { id: string; action: "select"; items: Item[] } | { id: string; action: "notify"; message: string };
export type WorkflowInput = Pick<PersonalWorkflow, "version" | "steps" | "required"> & {
  trigger?: Exclude<PersonalWorkflow["trigger"], { kind: "file" }> | { kind: "file"; path: string };
};

export interface PersonalWorkflow {
  activities?: Activity[];
  version: 1;
  steps: Step[];
  trigger?:
    | { kind: "manual" }
    | SignalTrigger
    | { kind: "task"; taskId: string }
    | { kind: "file"; path: string; digest: string }
    | TimeTrigger;
  armed?: boolean;
  required: string[];
  cursor: number;
  selected?: string[];
  paused?: boolean;
  approval?: string;
  results: Array<{ id: string; step: string; excerpt: string; sha256: string; passed: boolean }>;
}
function text(value: unknown): value is string {
  return typeof value === "string" && !!value.trim() && value.length <= 300;
}
function parseTrigger(trigger: PersonalWorkflow["trigger"]) {
  if (trigger === undefined) return;
  if (trigger.kind === "signal") return signalTrigger(trigger);
  if (trigger.kind === "manual") return { kind: "manual" } as const;
  if (trigger.kind === "task" && text(trigger.taskId)) return { kind: "task", taskId: trigger.taskId } as const;
  if (trigger.kind === "file" && text(trigger.path)) return { kind: "file", path: trigger.path, digest: "" } as const;
  if (trigger.kind === "time") return timeTrigger(trigger);
  throw Error("未知触发方式");
}

export function parseWorkflow(input: unknown): PersonalWorkflow {
  const value = input as PersonalWorkflow;
  if (
    value?.version !== 1 ||
    !Array.isArray(value.steps) ||
    !value.steps.length ||
    value.steps.length > 32 ||
    !Array.isArray(value.required) ||
    !value.required.length
  )
    throw Error("无效工作流");
  const trigger = parseTrigger(value.trigger);
  const steps: Step[] = value.steps.map((step) => {
    if (text(step?.id) && step.action === "notify" && text(step.message))
      return { id: step.id, action: step.action, message: step.message };
    if (
      !text(step?.id) ||
      step.action !== "select" ||
      !Array.isArray(step.items) ||
      !step.items.length ||
      step.items.length > 100
    )
      throw Error("无效选篇步骤");
    const items = step.items.map((item) => {
      if (!text(item?.id) || !text(item.path) || !text(item.contains)) throw Error("需要选篇标识、文件和验收条件");
      return { id: item.id, path: item.path, contains: item.contains };
    });
    if (new Set(items.map((item) => item.id)).size !== items.length) throw Error("选篇标识重复");
    return { id: step.id, action: step.action, items };
  });
  const ids = new Set(steps.map((s) => s.id));
  if (ids.size !== steps.length || value.required.some((id) => !ids.has(id))) throw Error("验收步骤无效");
  return {
    version: 1,
    steps,
    ...(trigger ? { trigger, armed: true } : {}),
    required: [...value.required],
    cursor: 0,
    results: [],
  };
}
