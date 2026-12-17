// 用已有截止时钟落实一次性定时工作流的补跑期限，旧定义保持跳过。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { digest } from "./workflow-watch.js";
import { atDeadline } from "../runtime/deadlines.js";
import { validDeadline } from "../runtime/signals.js";

type Verification = { kind: "verify"; path: string; sha256: string };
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

function verify(cwd: string, policy: Verification, wake: () => void, missed: (review: boolean) => void) {
  let active = true;
  void digest(cwd, policy.path).catch(() => undefined).then(value => {
    if (!active) return;
    if (value === policy.sha256) wake();
    else missed(true);
  });
  return () => { active = false; };
}

export function watchClock(cwd: string, trigger: TimeTrigger, wake: () => void, missed: (review: boolean) => void) {
  const due = Date.parse(trigger.at);
  const late = Date.now() - due;
  if (late < 0) return atDeadline(due, wake);
  const policy = trigger.missed;
  if (policy?.kind === "verify") return verify(cwd, policy, wake, missed);
  if (policy?.kind === "coalesce" || (policy?.kind === "catchup" && late <= policy.maxDelayMs)) {
    return atDeadline(Date.now(), wake);
  }
  missed(policy?.kind === "review");
}
