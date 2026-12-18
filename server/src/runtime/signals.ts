// 按项目、主体和观察对象识别工作流信号。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
type Policy = { afterVersion?: number } & (
  | { kind: "latest" | "each" }
  | { kind: "batch"; count: number }
  | { kind: "debounce"; quietMs: number }
  | { kind: "threshold" | "accumulate"; minimum: number }
);

export interface SignalTrigger {
  kind: "signal";
  subject: string;
  match: "all" | "any" | "sequence";
  names: string[];
  policy?: Policy;
  group?: string;
  deadline?: string;
  status?: "pending" | "processing" | "handled" | "expired" | "deferred" | "cancelled";
  eventIds?: string[];
}

export function label(value: unknown): value is string {
  return typeof value === "string" && /^[\p{L}\p{N}_.:-]{1,96}$/u.test(value);
}

function validNames(names: unknown) {
  return Array.isArray(names) && names.length >= 1 && names.length <= 16 &&
    names.every(label) && new Set(names).size === names.length;
}

function positive(value: number, max: number) {
  return Number.isSafeInteger(value) && value > 0 && value <= max;
}

function validPolicy(policy: Policy) {
  const only = (param?: string) => Object.keys(policy).every(key => ["kind", "afterVersion", param].includes(key));
  const numeric = (minimum: number) => only("minimum") && Number.isFinite(minimum);
  switch (policy.kind) {
    case "batch": return only("count") && positive(policy.count, 128);
    case "threshold": return numeric(policy.minimum);
    case "accumulate": return numeric(policy.minimum) && policy.minimum > 0;
    case "debounce": return only("quietMs") && positive(policy.quietMs, 86_400_000);
    case "each":
    case "latest": return only();
    default: return false;
  }
}

function deliveryPolicy({ policy, names }: SignalTrigger) {
  if (policy === undefined) return;
  if (!policy || names.length !== 1 || !validPolicy(policy)) throw Error("信号策略无效");
  const { afterVersion } = policy;
  if (afterVersion !== undefined && (!Number.isSafeInteger(afterVersion) || afterVersion < 0)) throw Error("版本游标无效");
  return policy;
}

export function signalTrigger(input: SignalTrigger): SignalTrigger {
  const keys = ["kind", "subject", "match", "names", "deadline", "group", "policy"];
  if (Object.keys(input).some(key => !keys.includes(key))) throw Error("信号等待包含未知参数");
  const { subject, match, names } = input;
  if (!label(subject) || !["all", "any", "sequence"].includes(match) || !validNames(names)) {
    throw Error("信号触发条件无效");
  }
  const { deadline, group } = input;
  if (group !== undefined && !label(group)) throw Error("竞争组无效");
  if (deadline !== undefined && !validDeadline(deadline)) throw Error("信号等待需要带时区的有效截止时间");
  return { kind: "signal", subject, match, names: [...names], deadline, group, policy: deliveryPolicy(input), status: "pending" };
}

export function validDeadline(value: unknown): value is string {
  return typeof value === "string" && /(?:Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value));
}

export function signalScope(project: string, agentId: string | undefined, subject: string) {
  return JSON.stringify([project, agentId ?? "local", subject]);
}
