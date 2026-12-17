// 在独立任务中执行已批准的后续方案，恢复时先核对已登记的任务身份。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { CommandRejectedError } from "../task/task-runtime.js";
import { Maintenance, monitoring } from "./maintenance.js";
import { branchResumeBlocked } from "./branches.js";
import { lstat } from "node:fs/promises";
import { controlBlock } from "../runtime/storage/control.js";
import type { getTaskContext } from "../task/task-context.js";
import type { TaskModelRef, TaskState } from "../task/types.js";
import { discoveryFor, inside } from "./continuation.js";
import { publicResearchTask } from "./progress.js";
import { projectPath } from "./project.js";
import type { GoalOrigin, ResearchCheckpoint } from "./types.js";

type Context = ReturnType<typeof getTaskContext>;
type Start = (cwd: string, goal: string, model: TaskModelRef | undefined,
  options: Record<string, unknown>, origin: GoalOrigin) => Promise<TaskState>;

function canLaunch(task: TaskState) {
  const state = task.autonomy;
  if (task.status !== "completed" || state?.termination?.kind !== "verified") return false;
  if (state.continuation?.status !== "active" || !state.suggestion || state.suggestion.reason) return false;
  return state.suggestion.evidenceJobId === state.lastResult?.job_id && Date.parse(state.continuation.expiresAt) > Date.now();
}

function link(task: TaskState): GoalOrigin {
  const state = task.autonomy!;
  return {
    kind: "explore", rootTaskId: state.origin?.rootTaskId ?? task.id, parentTaskId: task.id,
    ordinal: (state.origin?.ordinal ?? 0) + 1, key: "explore:" + task.id + ":" + state.suggestion!.evidenceJobId,
  };
}

function optionsFor(task: TaskState, writeRoot: string) {
  const state = task.autonomy!;
  const { expiresAt, perRun } = state.continuation!;
  return {
    agentId: task.runtime!.agentId, cwd: task.cwd, maxCycles: perRun.maxCycles, decisionBudget: perRun.decisionBudget,
    permissions: { commands: [], writeRoots: [writeRoot] },
    authority: { level: "L3", uses: ["read", "process", "model", "persist"] },
    budget: { requests: perRun.requests, experiments: perRun.experiments, deadline: expiresAt },
  };
}

async function newOutput(task: TaskState, dir: string, path: string) {
  const root = await projectPath(task.cwd, dir);
  if (!inside(root, await projectPath(task.cwd, path))) throw Error("候选产物位于授权范围之外");
  const exists = await lstat(root).then(() => true, error => {
    if (error.code !== "ENOENT") throw error;
    return false;
  });
  if (exists) throw Error("后续实验目录已存在，请先核对原件");
}

function bindBranch(parent: TaskState, child: ResearchCheckpoint, origin: GoalOrigin) {
  const batch = parent.autonomy?.branches;
  const row = batch?.branches[origin.ordinal - 1];
  if (!row || batch?.status !== "active" || origin.key !== "branch:" + batch.id + ":" + row.key
    || origin.folderId !== row.folderId || origin.artifact !== row.artifact || child.decision!.budget.limit !== row.decisionBudget) {
    throw Error("分支与父任务登记不符");
  }
  child.decision!.mission.condition = { kind: "file_exists", path: row.artifact };
  child.decision!.mission.review = "confirmed";
}

function transition(task: TaskState, action: string) {
  const config = task.autonomy!.continuation;
  if (!config || task.autonomy!.origin || config.status === "stopped") return;
  if (action === "stop") return "stopped";
  if (action === "pause" && config.status === "active") return "paused";
  if (action === "resume" && config.status === "paused" && Date.parse(config.expiresAt) > Date.now()) return "active";
}

/** 仅在前一目标验证后推进。遇到重启先按原作业定位已创建的独立任务。 */
export class FollowUps {
  private readonly pending = new Map<string, Promise<void>>();
  private closed = false;
  private readonly maintenance = new Maintenance(() => this.context(), (parent, origin) => {
    const state = parent.autonomy!;
    return this.start(parent.cwd, state.goal, parent.model, {
      ...optionsFor(parent, state.continuation!.directory), acceptance: state.decision!.acceptance,
    }, origin);
  });

  constructor(private readonly context: () => Context, private readonly start: Start,
    private readonly hold: (id: string, reason: string) => Promise<void>) {}

  enabled(task: TaskState) {
    const origin = task.autonomy?.origin;
    if (!origin) return true;
    if (origin.kind === "branch") {
      return this.context().store.get(origin.parentTaskId)?.autonomy?.branches?.status === "active";
    }
    const config = this.context().store.get(origin.rootTaskId)?.autonomy?.continuation;
    return config?.status === "active" && Date.parse(config.expiresAt) > Date.now();
  }

  async control(id: string, version: number, action: string) {
    const { store, hub } = this.context();
    const task = store.get(id);
    if (this.closed || !task || task.runtime?.version !== version) return;
    const status = transition(task, action);
    if (!status || (status === "active" && controlBlock(store.checkpoints, task))) return;
    store.update(id, s => {
      const config = s.autonomy!.continuation!;
      config.status = status;
      delete config.reason;
    });
    this.maintenance.detach(id);
    const children = store.findAll().filter(child => child.autonomy?.origin?.rootTaskId === id);
    if (status === "active") {
      for (const item of [task, ...children]) this.observe(item);
    } else {
      await this.suspend(children);
    }
    await hub.emit(id, "task_updated", publicResearchTask(task));
    return status;
  }

  private async suspend(children: TaskState[]) {
    for (const child of children) {
      if (["completed", "failed", "archived", "paused"].includes(child.status)) continue;
      await this.hold(child.id, "原目标的持续授权已暂停或停止，请核对在途结果");
    }
  }

  private linked(key: string) {
    return this.context().store.findAll().find(task => task.autonomy?.origin?.key === key);
  }

  checkCommand(task: TaskState, type: string) {
    if (["getQueue", "abort"].includes(type)) return;
    const origin = task.autonomy?.origin;
    if (origin && type === "archive") return;
    if (branchResumeBlocked(task.autonomy)) throw new CommandRejectedError("branch_conflict", "并行实验尚未结束");
    if (!origin) return;
    this.checkChild(task, type, origin.kind);
  }

  private checkChild(task: TaskState, type: string, kind: GoalOrigin["kind"]) {
    const changes = ["prompt", "steer", "followUp", "setModel"].includes(type);
    const active = this.enabled(task);
    if (kind === "branch" && (changes || !active)) {
      throw new CommandRejectedError("branch_conflict", "并行实验期间不能改动绑定的目标与模型");
    }
    if (!active) throw new CommandRejectedError("goal_inactive", "持续授权已暂停、停止或到期");
    if (changes) throw new CommandRejectedError("goal_bound", "后续任务已绑定原目标及其授权范围");
  }

  branchProject(origin: GoalOrigin | undefined, agentId: unknown) {
    if (origin?.kind !== "branch") return;
    const parent = this.context().store.get(origin.parentTaskId);
    if (!parent || parent.runtime?.agentId !== (agentId ?? "local")) throw Error("分支主体与父任务不一致");
    return parent.cwd;
  }

  attach(origin: GoalOrigin, child: ResearchCheckpoint) {
    const existing = this.linked(origin.key);
    if (existing) return existing;
    const { store } = this.context();
    const parent = store.get(origin.parentTaskId);
    if (!parent || controlBlock(store.checkpoints, parent)) throw Error("原任务不可推进");
    child.origin = origin;
    if (origin.kind === "branch") bindBranch(parent, child, origin);
    if (origin.kind === "maintenance") {
      if (!monitoring(parent)) throw Error("维护责任已变更");
      child.decision!.mission.brief = parent.autonomy!.decision!.mission.brief;
    }
    if (origin.kind === "explore") this.bindExploration(parent, origin, child);
  }

  private bindExploration(parent: TaskState, origin: GoalOrigin, child: ResearchCheckpoint) {
    const state = parent.autonomy!;
    if (!this.enabled(parent) || !canLaunch(parent) || link(parent).key !== origin.key) throw Error("持续授权已变化");
    const mission = child.decision!.mission;
    mission.condition = state.suggestion!.condition;
    mission.brief = state.decision?.mission.brief;
    mission.review = "confirmed";
    child.continuation = structuredClone(state.continuation);
  }

  async activate(id: string, version: number) {
    const { store, hub } = this.context();
    const task = store.get(id);
    if (this.closed || !task || !canLaunch(task) || task.runtime?.version !== version) return;
    if (!this.enabled(task) || controlBlock(store.checkpoints, task)) return;
    const origin = link(task);
    const child = this.linked(origin.key) ?? await this.launch(task, origin);
    if (!child) return;
    if (child.id !== task.autonomy!.suggestion!.activatedTaskId) {
      store.update(id, s => { s.autonomy!.suggestion!.activatedTaskId = child.id; });
      await hub.emit(id, "task_updated", publicResearchTask(task));
    }
    return child.id;
  }

  private async launch(task: TaskState, origin: GoalOrigin) {
    const state = task.autonomy!;
    const scope = discoveryFor(state, state.lastResult!);
    if (!scope) return;
    const proposal = state.suggestion!;
    await newOutput(task, scope.writeRoot, proposal.condition.path);
    return this.start(task.cwd, proposal.objective, task.model, optionsFor(task, scope.writeRoot), origin);
  }

  observe(task: TaskState) {
    this.maintenance.observe(task);
    if (this.closed || this.pending.has(task.id) || !canLaunch(task)) return;
    const state = task.autonomy!;
    if (state.suggestion!.activatedTaskId || state.continuation!.mode !== "explore") return;
    const work = this.activate(task.id, task.runtime!.version).catch(async () => {
      if (this.closed) return;
      const { store, hub } = this.context();
      store.update(task.id, s => { s.autonomy!.suggestion!.reason = "后续目标无法安全启动，请核对授权与产物目录"; });
      await hub.emit(task.id, "task_updated", publicResearchTask(task));
    });
    this.pending.set(task.id, work.then(() => {}).finally(() => this.pending.delete(task.id)));
  }

  async close() {
    this.closed = true;
    await this.maintenance.close();
    await Promise.allSettled(this.pending.values());
  }
}
