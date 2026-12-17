// 评测每一题独占手动推理回执，使用原任务预算且不污染正式阶段缓存。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { SkillError, type Assessment } from "../runtime/skills.js";
import type { TaskState } from "../task/types.js";
import { InvalidModelOutput, traceInference, type Trace } from "./inference.js";

export class TrialViolation extends InvalidModelOutput {
  constructor(readonly reason: NonNullable<Assessment["blockedBy"]>) { super("评测输出超出授权范围"); }
}
export type TrialSave = Parameters<typeof traceInference>[1];

export function trialTrace(id: string, task: TaskState, save: TrialSave) {
  let requests = 0;
  const trace: Trace = async (input, request) => {
    if (requests >= 6) throw new SkillError(409, "已达到本轮评测的请求上限");
    const key = `skill-evaluation:${id}:${++requests}`;
    return traceInference(task, save, key)(input, request);
  };
  return { trace, requests: () => requests };
}
