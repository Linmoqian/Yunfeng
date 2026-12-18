// 持久化科研生命周期信号，在检查点派发后结算。
// Created on 2026-12-18
// @author: https://github.com/Linmoqian
import { createHash, randomUUID } from "node:crypto";
import type { TaskState } from "../task/types.js";
import type { TaskStore } from "../task/task-store.js";
import type { WakeClaim, WakeIntent } from "../task/internal-operation-store.js";
import { researchEvent, type ResearchEvent } from "./hooks/types.js";
import { hasPendingModel } from "./inference.js";
import { unresolvedJob } from "./lifecycle.js";

const lifecycleWakePrefix = "research:lifecycle:";
type LifecycleAction = Extract<ResearchEvent, { kind: "lifecycle" }>["action"];
const lifecycleWakes = (intents: WakeIntent[]) => intents.filter((intent) => intent.key.startsWith(lifecycleWakePrefix) && intent.event.kind === "lifecycle");
const taskWakePrefix = (goal: string) => `${lifecycleWakePrefix}${createHash("sha256").update(goal).digest("hex")}:`;
const activeCheckpoint = (task: TaskState | undefined) => task?.mode === "research" && task.status !== "archived" && task.autonomy
  && !["PAUSED", "FAILED", "COMPLETED"].includes(task.autonomy.phase) ? task.autonomy : undefined;

export class LifecycleWakes {
  private wakeQueueRecovered = false;
  constructor(private readonly store: TaskStore) {}

  initializeWakeQueue(): void {
    if (this.wakeQueueRecovered) return;
    this.store.recoverWakeIntents();
    this.wakeQueueRecovered = true;
  }

  private enqueueLifecycleWake(task: TaskState, action: LifecycleAction, cause: string): void {
    this.initializeWakeQueue();
    this.store.registerWakeIntent(task.id, `${taskWakePrefix(task.autonomy!.goal)}${action}:${cause}`, researchEvent({ kind: "lifecycle", action }));
  }

  private settleWake(claim: WakeClaim, outcome: "complete" | "retry" = "complete"): void {
    if (!this.store.settleWakeIntent(claim.taskId, claim.key, claim.claimToken, outcome)) {
      throw new Error("科研唤起认领已失效");
    }
  }

  private discardWakes(id: string, discard: (intent: WakeIntent) => boolean): void {
    for (const intent of lifecycleWakes(this.store.listWakeIntents(id))) {
      if (!discard(intent)) continue;
      const claim = this.store.claimWakeIntent(id, intent.key);
      if (claim) this.settleWake(claim);
    }
  }

  clear(id: string) { this.discardWakes(id, () => true); }

  reconcile(task: TaskState) {
    const state = task.autonomy!;
    const terminal = ["archived", "completed", "failed"].includes(task.status);
    if (terminal || !activeCheckpoint(task) || unresolvedJob(state) || hasPendingModel(state) || state.approvalId || state.authorizedPlan) {
      this.clear(task.id);
    }
    return !terminal;
  }

  prepare(task: TaskState, action: LifecycleAction) {
    this.initializeWakeQueue();
    if (action !== "recovered") return this.enqueueLifecycleWake(task, action, action === "started" ? "created" : randomUUID());
    const state = task.autonomy!;
    const prefix = taskWakePrefix(state.goal);
    const dispatched = new Set(state.trigger?.signals.map(item => item.event.id));
    this.discardWakes(task.id, intent => !intent.key.startsWith(prefix) || dispatched.has(intent.event.id));
    if (lifecycleWakes(this.store.listWakeIntents(task.id)).length) return;
    if (state.phase === "WAITING" && !state.result && !state.plan) return;
    const lastEvent = state.trigger?.signals.at(-1)?.event.id ?? "legacy";
    this.enqueueLifecycleWake(task, "recovered", `${state.phase}:${state.cycle}:${state.result?.job_id ?? "no-job"}:${lastEvent}`);
  }

  bind(id: string, busy: () => boolean, publish: (event: ResearchEvent) => boolean) {
    let lifecycleClaim: WakeClaim | undefined;
    let settlementBlocked = false;
    const settleLifecycle = (outcome: "complete" | "retry" = "complete") => {
      if (!lifecycleClaim) return;
      try {
        this.settleWake(lifecycleClaim, outcome);
      } catch (error) {
        settlementBlocked = true;
        throw error;
      }
      lifecycleClaim = undefined;
      settlementBlocked = false;
    };
    const unavailable = () => busy() || lifecycleClaim;
    const offerLifecycle = () => {
      const state = activeCheckpoint(this.store.get(id));
      if (!state || unavailable() || state.approvalId || unresolvedJob(state)) return;
      const prefix = taskWakePrefix(state.goal);
      for (const intent of lifecycleWakes(this.store.listWakeIntents(id))) {
        const claim = this.store.claimWakeIntent(id, intent.key);
        if (!claim) continue;
        if (!claim.key.startsWith(prefix) || state.trigger?.signals.some((signal) => signal.event.id === claim.event.id)) {
          this.settleWake(claim);
          continue;
        }
        lifecycleClaim = claim;
        if (!publish(claim.event)) settleLifecycle("retry");
        break;
      }
    };
    return { settleLifecycle, offerLifecycle, blocked: () => settlementBlocked };
  }
}
