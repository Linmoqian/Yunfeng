// 按已验收的输入监听维护偏差，每次独立核账并从持久任务恢复运行明细。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { createHash } from "node:crypto";
import { basename, dirname } from "node:path";
import { watchDirectory } from "../runtime/directory-watch.js";
import { controlBlock } from "../runtime/storage/control.js";
import type { getTaskContext } from "../task/task-context.js";
import type { TaskState } from "../task/types.js";
import { assess, fileHash, type Assessment } from "./acceptance.js";
import { projectPath } from "./project.js";
import { publicResearchTask } from "./progress.js";
import type { Continuation, GoalOrigin } from "./types.js";

type Context = ReturnType<typeof getTaskContext>;
type Launch = (parent: TaskState, origin: GoalOrigin) => Promise<TaskState>;

function deviation(proof: Partial<Assessment>) {
  return createHash("sha256").update(JSON.stringify([
    proof.inputSha256, proof.reportSha256, proof.outputSha256, proof.baselineSha256,
  ])).digest("hex");
}

/** 工具持有写槽期间只核对原始文件摘要，避免在授权回调中再次申请读槽。 */
export async function currentDeviation(task: TaskState) {
  const spec = task.autonomy!.decision!.acceptance!;
  const read = (path?: string) => path ? fileHash(task.cwd, path) : undefined;
  return deviation({
    inputSha256: await read(spec.input), reportSha256: await read(spec.report),
    outputSha256: await read(spec.output), baselineSha256: await read(spec.reduction?.baseline),
  });
}

function evidence(task: TaskState) {
  const rule = task.autonomy!.decision!.acceptance!;
  return [rule.input, rule.report, rule.output, rule.reduction?.baseline].filter((p): p is string => !!p);
}

function summary(child: TaskState) {
  const state = child.autonomy!;
  return {
    taskId: child.id, status: state.termination?.kind ?? child.status,
    spent: state.decision!.budget.spent, deviation: state.origin!.deviation!,
  };
}

function open(task: TaskState) {
  return !["completed", "failed", "archived", "aborted", "cancelled"].includes(task.status);
}

export function monitoring(task: TaskState) {
  const state = task.autonomy;
  const config = state?.continuation;
  return task.status === "completed" && state?.termination?.kind === "verified"
    && config?.mode === "maintain" && config.status === "active" && Date.parse(config.expiresAt) > Date.now();
}

/** 同一职责只保留一个检查，检查期间的新变化合并到下一次。 */
export class Maintenance {
  private readonly watchers = new Map<string, (() => void)[]>();
  private readonly queued = new Map<string, NodeJS.Timeout>();
  private readonly checking = new Map<string, Promise<void>>();
  private closed = false;

  constructor(private readonly context: () => Context, private readonly launch: Launch) {}

  observe(task: TaskState) {
    const parent = task.autonomy?.origin?.kind === "maintenance"
      ? this.context().store.get(task.autonomy.origin.parentTaskId) : task;
    if (parent?.autonomy?.continuation?.mode !== "maintain") return;
    this.enqueue(parent);
  }

  private enqueue(task: TaskState) {
    if (this.closed) return;
    clearTimeout(this.queued.get(task.id));
    this.queued.set(task.id, setTimeout(() => {
      this.queued.delete(task.id);
      const previous = this.checking.get(task.id) ?? Promise.resolve();
      const work = previous.then(() => this.inspect(task)).catch(() => this.failed(task));
      this.checking.set(task.id, work);
      void work.finally(() => {
        if (this.checking.get(task.id) === work) this.checking.delete(task.id);
      });
    }, 150).unref());
  }

  private update(task: TaskState, action: (state: Continuation) => void) {
    const { store, hub } = this.context();
    store.update(task.id, s => action(s.autonomy!.continuation!));
    void hub.emit(task.id, "task_updated", publicResearchTask(task)).catch(() => {});
  }

  private failed(task: TaskState) {
    this.detach(task.id);
    if (this.closed || !monitoring(task)) return;
    this.update(task, config => {
      config.status = "paused";
      config.reason = "监测或启动失败，请核对原始证据和目录后恢复";
    });
  }

  detach(id: string) {
    clearTimeout(this.queued.get(id));
    this.queued.delete(id);
    this.watchers.get(id)?.forEach(close => close());
    this.watchers.delete(id);
  }

  private async watch(task: TaskState) {
    if (this.watchers.has(task.id)) return;
    const files = await Promise.all(evidence(task).map(path => projectPath(task.cwd, path)));
    if (this.closed || !monitoring(task)) return;
    const hooks: (() => void)[] = [];
    this.watchers.set(task.id, hooks);
    for (const file of files) {
      const name = basename(file).toLowerCase();
      hooks.push(watchDirectory(dirname(file), {
        changed: path => { if (!path || path.toLowerCase() === name) this.enqueue(task); },
        failed: () => this.failed(task),
      }));
    }
  }

  private sync(task: TaskState) {
    const config = task.autonomy!.continuation!;
    const children = this.context().store.findAll().filter(child => child.autonomy?.origin?.kind === "maintenance"
      && child.autonomy.origin.parentTaskId === task.id);
    children.sort((a, b) => a.autonomy!.origin!.ordinal - b.autonomy!.origin!.ordinal);
    const runs = children.map(summary);
    if (JSON.stringify(config.runs ?? []) !== JSON.stringify(runs)) this.update(task, c => { c.runs = runs; });
    return children;
  }

  private async inspect(task: TaskState) {
    if (this.closed) return;
    const children = this.sync(task);
    const config = task.autonomy!.continuation!;
    if (!monitoring(task) || children.length >= config.maxRuns) return this.detach(task.id);
    await this.watch(task);
    if (this.closed || children.some(open)) return;
    const digest = await this.changed(task, children.at(-1));
    if (digest) await this.run(task, digest, children.length + 1);
  }

  private async run(task: TaskState, digest: string, ordinal: number) {
    if (this.closed || !monitoring(task) || controlBlock(this.context().store.checkpoints, task)) return;
    await this.launch(task, {
      kind: "maintenance", rootTaskId: task.id, parentTaskId: task.id, ordinal,
      key: "maintenance:" + task.id + ":" + ordinal, deviation: digest,
    });
    if (!this.closed) this.sync(task);
  }

  private async changed(task: TaskState, last?: TaskState) {
    const tree = task.autonomy!.decision!;
    const proof = await assess(task.cwd, tree.acceptance!, tree.assessment);
    if (!["unmet", "partial"].includes(proof.status) || proof.inputSha256 !== tree.assessment?.inputSha256) return;
    const digest = deviation(proof);
    if (last?.autonomy?.origin?.deviation === digest && last.autonomy.termination?.kind !== "verified") return;
    return digest;
  }

  async close() {
    this.closed = true;
    this.queued.forEach(clearTimeout);
    for (const id of this.watchers.keys()) this.detach(id);
    await Promise.allSettled(this.checking.values());
  }
}
