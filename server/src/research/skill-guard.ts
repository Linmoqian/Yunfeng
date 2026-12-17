// 按任务已确认的来源与摘要复核技能，拒绝缺失、撤权和静默换版。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import type { RuntimeCheckpoints } from "../runtime/storage/checkpoints.js";
import { catalogKey, methodPrompt, skillPin, versionKey, type SkillPin } from "../runtime/skills.js";
import { readSkills } from "../runtime/storage/skills.js";
import type { TaskState } from "../task/types.js";
import { DecisionBlocked } from "./decision/engine.js";
import { loadResearchSkills, protectSkill } from "./skills.js";

export type { SkillPin };
type Method = { pin: SkillPin; prompt: string };
type Scope = { cwd: string; agentDir: string; store: RuntimeCheckpoints; owner?: unknown };

function catalog(scope: Scope, name: string) {
  return readSkills(scope.store, catalogKey(scope.cwd, scope.owner, name));
}

function assertAllowed(scope: Scope, pin: SkillPin) {
  if (catalog(scope, pin.name).revoked.includes(versionKey(pin))) {
    throw new DecisionBlocked("科研技能已撤权，请核对后重新选版");
  }
}

async function published(scope: Scope, name: string, required?: SkillPin) {
  if (required && required.source !== "reviewed") return;
  const data = catalog(scope, name);
  const selected = required?.digest ?? data.active;
  if (!selected) return;
  if (!required) await protectSkill(scope.cwd, scope.agentDir, name);
  const item = data.versions.find(row => row.pin.digest === selected);
  if (item?.state === "revoked") throw new DecisionBlocked("科研技能已撤权，请核对后重新选版");
  if (item?.state !== "published") throw new DecisionBlocked("科研技能版本未发布或不可用");
  const prompt = methodPrompt(name, item.method);
  const pin = skillPin(name, "reviewed", item.method, prompt);
  if (pin.digest !== selected || pin.summaryDigest !== item.pin.summaryDigest) throw new DecisionBlocked("科研技能版本校验失败");
  return { pin, prompt, bytes: Buffer.byteLength(item.method) };
}

async function resolveSkills(scope: Scope, names: string[], required?: SkillPin[]) {
  const selected = new Map<string, Method>();
  let bytes = 0;
  for (const name of names) {
    const item = await published(scope, name, required?.find(pin => pin.name === name));
    if (!item) continue;
    selected.set(name, item);
    bytes += item.bytes;
  }
  const local = names.filter(name => !selected.has(name));
  const files = await loadResearchSkills(scope.cwd, scope.agentDir, local, required);
  if (files.total + bytes > 65536) throw new Error("科研 skill 总大小超过 64 KiB");
  files.pins.forEach((pin, i) => selected.set(pin.name, { pin, prompt: files.prompts[i]! }));
  const ordered = names.map(name => selected.get(name)!);
  for (const item of ordered) assertAllowed(scope, item.pin);
  return ordered;
}

export async function pinSkills(cwd: string, agentDir: string, names: string[], store: RuntimeCheckpoints, owner?: unknown) {
  const methods = await resolveSkills({ cwd, agentDir, store, owner }, names);
  return methods.map(item => item.pin);
}

export function skillGuard(task: TaskState, agentDir: string, store: RuntimeCheckpoints) {
  return async (): Promise<readonly string[]> => {
    const state = task.autonomy!;
    if (!state.skills?.length) return [];
    if (state.skillPins?.length !== state.skills.length) throw new DecisionBlocked("科研技能缺少已确认版本，请核对后绑定");
    const scope = { cwd: task.cwd, agentDir, store, owner: task.runtime?.agentId };
    try {
      const current = await resolveSkills(scope, state.skills, state.skillPins);
      const pins = current.map(item => item.pin);
      if (JSON.stringify(pins) === JSON.stringify(state.skillPins)) return current.map(item => item.prompt);
    } catch (error) {
      if (error instanceof DecisionBlocked) throw error;
    }
    throw new DecisionBlocked("科研技能版本缺失或内容已变化，请核对后绑定");
  };
}
