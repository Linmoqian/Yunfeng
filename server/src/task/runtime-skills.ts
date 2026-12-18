// 本机科研技能操作只接受已登记任务，按服务端的项目、主体和版本裁定权限。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { json, type RouteResult } from "../routes.js";
import { getAgentDir } from "../agent/sdk.js";
import { getResearchService, publicResearchTask } from "../research/service.js";
import { invalidatePlan } from "../research/recovery.js";
import { protectSkill } from "../research/skills.js";
import { pinSkills } from "../research/skill-guard.js";
import { hasPendingModel } from "../research/inference.js";
import { changeSkills, readSkills } from "../runtime/storage/skills.js";
import { candidateVersion, catalogKey, draft, preapprove, publish, revoke, rollback, SkillError, type SkillPin, versionKey } from "../runtime/skills.js";
import { assess } from "./runtime-skills-evaluation.js";
import { getTaskContext } from "./task-context.js";
import type { TaskState } from "./types.js";

type Body = Record<string, unknown>;

function fields(body: Body, extras: string[]) {
  const allowed = ["taskId", "name", "action", ...extras];
  if (Object.keys(body).some(field => !allowed.includes(field))) throw new SkillError(400, "存在未授权的操作字段");
}

function keyOf(task: TaskState, name: string) {
  return catalogKey(task.cwd, task.runtime?.agentId, name);
}

async function withdraw(task: TaskState, name: string, body: Body) {
  fields(body, ["expectedVersion", "source", "digest"]);
  const { store } = getTaskContext();
  const key = keyOf(task, name);
  const pin = body.source === "reviewed"
    ? readSkills(store.checkpoints, key).versions.find(item => item.pin.digest === body.digest)?.pin
    : task.autonomy!.skillPins?.find(item => item.name === name);
  if (!pin || pin.source !== body.source || pin.digest !== body.digest) throw new SkillError(403, "请核实技能来源和版本");
  const { version } = changeSkills(store.checkpoints, key, body.expectedVersion, catalog => revoke(catalog, pin));
  const active = store.findAll().filter(item => item.mode === "research" && keyOf(item, name) === key
    && !["completed", "failed", "archived"].includes(item.status)
    && item.autonomy?.skillPins?.some(p => p.name === name && versionKey(p) === versionKey(pin)));
  await Promise.all(active.map(item => getResearchService().pause(item.id, "科研技能已撤权，请核对后重新选版")));
  return { version };
}

async function inspect(task: TaskState, name: string) {
  const pin = task.autonomy!.skillPins?.find(item => item.name === name);
  const selected = task.autonomy!.skills?.includes(name);
  const local = selected && await pinSkills(task.cwd, getAgentDir(), [name],
    getTaskContext().store.checkpoints, task.runtime?.agentId).catch(() => undefined);
  const candidate = local ? local[0] : undefined;
  const catalog = readSkills(getTaskContext().store.checkpoints, keyOf(task, name));
  const revoked = pin && catalog.revoked.includes(versionKey(pin));
  const denied = candidate && catalog.revoked.includes(versionKey(candidate));
  const { active, version, versions } = catalog;
  return { version, pin, revoked, candidate: denied ? undefined : candidate, active, versions, preapproved: catalog.preapproved?.digest };
}

function bindable(task: TaskState, version: unknown) {
  const state = task.autonomy!;
  return task.runtime?.version === version && state.phase === "PAUSED" && task.status === "waiting_input"
    && !state.jobId && !state.result && !state.approvalId && !state.authorizedPlan && !hasPendingModel(state);
}

function replacePin(task: TaskState, replacement: SkillPin) {
  const state = task.autonomy!;
  const pins = new Map(state.skillPins?.map(pin => [pin.name, pin]));
  pins.set(replacement.name, replacement);
  state.skillPins = state.skills!.flatMap(name => pins.get(name) ?? []);
  invalidatePlan(state);
  delete state.plan;
  state.reason = "技能版本已确认，等待显式继续";
  task.currentAction = state.reason;
}

async function bind(task: TaskState, name: string, body: Body) {
  fields(body, ["expectedVersion", "expectedTaskVersion", "source", "digest", "summaryDigest"]);
  const { version, candidate } = await inspect(task, name);
  if (!candidate || version !== body.expectedVersion || !bindable(task, body.expectedTaskVersion)
    || candidate.source !== body.source || candidate.digest !== body.digest || candidate.summaryDigest !== body.summaryDigest) {
    throw new SkillError(409, "请暂停任务并重新核对技能来源与版本");
  }
  const { store, hub } = getTaskContext();
  store.update(task.id, current => replacePin(current, candidate));
  await hub.emit(task.id, "task_updated", publicResearchTask(task));
  return { version, pin: candidate };
}

async function propose(task: TaskState, name: string, body: Body) {
  fields(body, ["method", "expectedVersion"]);
  await protectSkill(task.cwd, getAgentDir(), name);
  const { checkpoints } = getTaskContext().store;
  const catalog = changeSkills(checkpoints, keyOf(task, name), body.expectedVersion, item => draft(item, name, body.method));
  return { version: catalog.version, pin: catalog.versions.at(-1)!.pin };
}

function preview(task: TaskState, name: string, body: Body) {
  fields(body, ["expectedVersion", "digest"]);
  const current = readSkills(getTaskContext().store.checkpoints, keyOf(task, name));
  if (current.version !== body.expectedVersion) throw new SkillError(409, "请重新核对技能目录");
  candidateVersion(current, body.digest);
  return { kind: "preview", eligible: false, requests: 0, pairs: 3, version: current.version };
}

async function release(task: TaskState, name: string, body: Body) {
  fields(body, ["expectedVersion", "digest"]);
  await protectSkill(task.cwd, getAgentDir(), name);
  const { checkpoints } = getTaskContext().store;
  const { version, active } = changeSkills(checkpoints, keyOf(task, name), body.expectedVersion, catalog => {
    const model = task.autonomy!.decisionModel ?? task.model;
    if (body.action === "publish") return publish(catalog, body.digest);
    if (body.action === "rollback") return rollback(catalog, body.digest);
    if (!model || task.autonomy!.phase !== "PAUSED") throw new SkillError(409, "请先选择模型并暂停任务");
    preapprove(catalog, body.digest, task.id, model);
  });
  return { version, active };
}

function skillTarget(body: Body) {
  if (typeof body?.taskId !== "string" || typeof body.name !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(body.name)) {
    throw new SkillError(400, "请指定任务和有效技能名称");
  }
  const task = getTaskContext().store.get(body.taskId);
  if (task?.mode !== "research" || !task.autonomy || !task.runtime) throw new SkillError(403, "需要本机科研任务");
  return { task, name: body.name };
}

async function dispatch(body: Body) {
  const { task, name } = skillTarget(body);
  if (body.action === "draft") return propose(task, name, body);
  if (body.action === "revoke") return withdraw(task, name, body);
  if (body.action === "inspect") { fields(body, []); return inspect(task, name); }
  if (body.action === "bind") return bind(task, name, body);
  if (body.action === "evaluate") {
    fields(body, ["expectedVersion", "digest", "maxRequests"]);
    return assess(task, name, body);
  }
  if (body.action === "preview") return preview(task, name, body);
  if (typeof body.action === "string" && ["publish", "rollback", "preapprove"].includes(body.action)) return release(task, name, body);
  throw new SkillError(400, "技能操作无效");
}

export async function skillsRequest(body: Body): Promise<RouteResult> {
  try { return json(await dispatch(body)); }
  catch (error) {
    if (!(error instanceof SkillError)) throw error;
    const code = { 400: "invalid_skill", 403: "skill_denied", 409: "skill_conflict" }[error.status];
    return json({ error: { code, message: error.message, retryable: false } }, error.status);
  }
}
