/* 科研任务阶段与暂停恢复控制，以服务端检查点为准。
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */
import { useState } from "react";
import { Button, Collapse, Popover } from "antd";
import { Ellipsis, GitFork, Pause, Play } from "lucide-react";
import { sendTaskCommand, type TaskState } from "../../../services/taskService";
import { researchProgress } from "../researchPresentation";
import { ProgressCapsule } from "./ProgressCapsule";
import { ResearchPaperIntake } from "./ResearchPaperIntake";
import { ResearchReport } from "./ResearchReport";
import { ResearchEvidence } from "./ResearchEvidence";
import { RuntimeUsage } from "./RuntimeUsage";
import { RuntimeControls } from "./RuntimeControls";
import { GoalReview, pendingGoal } from "./GoalReview";
import { GoalRecord } from "./GoalRecord";
import { RuntimeAgent } from "./RuntimeAgent";
import { pendingJob } from "./JobReview";
import { Capsule } from "./Capsule";
import { ResearchResponseClock } from "./ResearchActivity";
import styles from "./ResearchRuntimeCard.module.css";
const labels = { OBSERVING: "查看进展", PLANNING: "分析中", EXECUTING: "实验中", WAITING: "等待中", REFLECTING: "整理结果", PAUSED: "已暂停", COMPLETED: "已完成", FAILED: "需要处理" };
export function ResearchRuntimeCard({ task, graphOpen, onToggleGraph, offline }: { task: TaskState; graphOpen?: boolean; onToggleGraph?: () => void; offline?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const state = task.autonomy;
  if (!state) return null;
  const paused = state.phase === "PAUSED" || state.phase === "FAILED";
  const nodes = state.decision?.nodes.filter((node) => node.kind !== "group") ?? [];
  async function control() {
    setBusy(true); setError(null);
    try { await sendTaskCommand(task, { type: paused ? "retry" : "abort" }); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "操作失败"); }
    finally { setBusy(false); }
  }
  return <aside className={styles.card} aria-label="科研自主任务">
    <Capsule className={styles.line} value={state.phase}><strong aria-live="polite">科研 · {stateLabel(state)}</strong>
      {(paused || state.phase === "COMPLETED") && <ResearchResponseClock task={task} working={false} />}
      {state.phase !== "COMPLETED" && !pendingGoal(task) && !pendingJob(state) && <Button size="small" disabled={offline} loading={busy} onClick={() => void control()} icon={paused ? <Play size={14} /> : <Pause size={14} />}>{paused ? "继续" : "暂停"}</Button>}
      {onToggleGraph && <Button id={`research-graph-${task.id}`} type="text" size="small" aria-label="研究分支关系图" title="研究分支关系图" aria-pressed={Boolean(graphOpen)} icon={<GitFork size={15} />} onClick={onToggleGraph} />}
      <Popover trigger="click" destroyOnHidden title="运行详情" content={<ResearchDetails task={task} offline={offline} />}>
        <Button type="text" size="small" aria-label="运行详情" title="运行详情" icon={<Ellipsis size={16} />} />
      </Popover>
    </Capsule>
    {nodes.length > 0 && !state.component?.state.progress && <div className={styles.progress}><ProgressCapsule label="任务节点" current={nodes.filter((node) => node.status === "succeeded").length} total={nodes.length} title="当前目标树中已验收的任务节点；任务树调整时总数会变化" /></div>}
    <ResearchPaperIntake task={task} />
    {state.component && <div className={styles.report}><ResearchReport key={state.component.state.jobId} snapshot={state.component} /></div>}
    {graphOpen && (paused || state.approvalId) && <p aria-live="polite">{researchProgress(state)}</p>}
    {error && <p role="alert">{error}</p>}
  </aside>;
}

function stateLabel(state: NonNullable<TaskState["autonomy"]>) {
  if (pendingJob(state)) return "待核对外部影响";
  if (state.approvalId) return "待确认";
  if (state.phase === "WAITING" && state.jobId) return "实验中";
  return labels[state.phase];
}

function DecisionBudget({ budget }: { budget: { spent: number; limit: number } }) {
  const remaining = Math.max(0, Number((budget.limit - budget.spent).toFixed(6)));
  return <p>决策预算已用 {budget.spent} / {budget.limit}<span>，剩余 {remaining}</span></p>;
}

function ResearchDetails({ task, offline }: { task: TaskState; offline?: boolean }) {
  const state = task.autonomy!;
  const decision = state.decision;
  const selected = decision?.nodes.find(node => node.id === decision.selectedId);
  return <section aria-label="任务运行记录" className={styles.details}>
    <p>第 {state.cycle} / {state.maxCycles} 轮</p>
    <p>{state.reason}</p>
    {selected && <strong>{selected.presentation?.title ?? selected.objective}</strong>}
    {decision?.reason && decision.reason.trim() !== state.reason.trim() && <p>{decision.reason}</p>}
    {decision?.budget && <DecisionBudget budget={decision.budget} />}
    <ResearchEvidence decision={decision} />
    {task.runtime && <p>运行编号 <code>{task.runtime.runId}</code></p>}
    {task.runtime && <Collapse ghost size="small" destroyOnHidden items={[
      ...(pendingGoal(task) ? [{ key: "goal", label: "核对验收条件", children: <GoalReview key={task.runtime.version} task={task} offline={offline} /> }] : []),
      { key: "origin", label: "目标与来源", children: <GoalRecord key={task.runtime.version} task={task} offline={offline} /> },
      { key: "agent", label: "Agent 与授权", children: <RuntimeAgent key={task.id} task={task} offline={offline} /> },
      { key: "usage", label: "用量和回执", children: <RuntimeUsage key={task.runtime.version} task={task} offline={offline} /> },
      { key: "controls", label: "运行控制", children: <RuntimeControls key={task.id} task={task} offline={offline} /> },
    ]} />}
    <small>{task.cwd}</small>
  </section>;
}
