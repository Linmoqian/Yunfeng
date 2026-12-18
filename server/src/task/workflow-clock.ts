// 用已有截止时钟落实一次性定时工作流的补跑期限，旧定义保持跳过。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { digest } from "./workflow-watch.js";
import { atDeadline } from "../runtime/deadlines.js";
import type { TimeTrigger, Verification } from "./workflow-definition.js";
export { timeTrigger, type TimeTrigger } from "./workflow-definition.js";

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
