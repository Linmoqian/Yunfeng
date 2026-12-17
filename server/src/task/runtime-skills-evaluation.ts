// 本机显式授权后，在科研任务原执行槽内评测当前方法与指定草案。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { MODEL_TIMEOUT_MS } from "../runtime/budget-meter.js";
import { getAgentDir } from "../agent/sdk.js";
import { getResearchService } from "../research/service.js";
import { protectSkill } from "../research/skills.js";
import { evaluateSkill } from "../research/strategy-evaluation.js";
import { candidateVersion, catalogKey, publish, SkillError, type SkillCatalog } from "../runtime/skills.js";
import { changeSkills, readSkills } from "../runtime/storage/skills.js";
import { getTaskContext } from "./task-context.js";
import type { TaskState } from "./types.js";

function reviewSlot(id: string) {
  try { return getResearchService().reviewSlot(id); }
  catch { throw new SkillError(409, "科研执行槽繁忙，请稍后再评测"); }
}

function authorized(catalog: SkillCatalog, digest: unknown, taskId: string, model: unknown) {
  const grant = catalog.preapproved;
  return grant?.taskId === taskId && grant.digest === digest && grant.model === JSON.stringify(model) && grant.baseline === catalog.active;
}

export async function assess(task: TaskState, name: string, body: Record<string, unknown>) {
  if (body.maxRequests !== 6) throw new SkillError(400, "请确认本轮最多六次模型请求");
  const { store } = getTaskContext();
  const { checkpoints } = store;
  const key = catalogKey(task.cwd, task.runtime?.agentId, name);
  const model = task.autonomy!.decisionModel ?? task.model;
  if (!model) throw new SkillError(409, "请先选择评测模型");
  await protectSkill(task.cwd, getAgentDir(), name);
  const catalog = readSkills(checkpoints, key);
  const candidate = candidateVersion(catalog, body.digest);
  const current = catalog.versions.find(v => v.pin.digest === catalog.active);
  const approved = authorized(catalog, body.digest, task.id, model);
  let expected = body.expectedVersion;
  const check = () => {
    if (task.autonomy?.phase !== "PAUSED" || readSkills(checkpoints, key).version !== expected) {
      throw new SkillError(409, "任务或评测版本已变化，请暂停并重新核对");
    }
  };
  check();
  const slot = reviewSlot(task.id);
  const signal = AbortSignal.any([slot.signal, AbortSignal.timeout(MODEL_TIMEOUT_MS)]);
  try {
    // 发出第一个请求前消费预授权并作废旧评测，失败或中断后不能复用。
    expected = changeSkills(checkpoints, key, expected, data => {
      delete candidateVersion(data, body.digest).assessment;
      if (data.preapproved?.digest === body.digest) delete data.preapproved;
    }).version;
    const assessment = await evaluateSkill({
      model, candidate, current, signal, check, task,
      save: change => { store.update(task.id, state => change(state.autonomy!)); },
    });
    await protectSkill(task.cwd, getAgentDir(), name);
    signal.throwIfAborted();
    check();
    const updated = changeSkills(checkpoints, key, expected, data => {
      candidateVersion(data, body.digest).assessment = assessment;
      if (approved && assessment.eligible) publish(data, body.digest);
    });
    return { version: updated.version, active: updated.active, assessment };
  } catch (error) {
    if (error instanceof SkillError) throw error;
    throw new SkillError(409, "评测中断或预算不足，请核对用量后再决定");
  } finally { slot.close(); }
}
