/* 会话内以实际状态说明下一步，按需展开当前节点和有限的核对凭据。
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */
import { useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { RuntimeProgress, RuntimeSummary, TaskState } from "@/lib/types";
import { TaskStatusCapsule } from "./TaskStatusCapsule";
import styles from "./TaskProgress.module.css";

const actual: Record<RuntimeProgress["actual"], string> = {
  running: "运行中", waiting: "等待中", approval: "待审批", paused: "已暂停",
  completed: "已完成", failed: "失败", archived: "已归档", reconciling: "待核对",
};
const business = { development: "开发会话", personal: "个人工作流", research: "科研任务", team: "团队派工" };
const source: Record<string, string> = { manual: "手动触发", task: "前置任务", file: "文件更新", time: "定时触发", signal: "事件触发" };
const kind: Record<string, string> = { model: "模型", job: "作业", file: "文件", tool: "工具", notification: "提醒" };
const outcome = { running: "进行中", succeeded: "成功", failed: "失败", unknown: "待核对", cancelled: "已取消" };
const actions: Record<string, string> = {
  propose: "提议", negotiate: "协商", confirm: "确认条件", accept: "接受", reject: "拒绝", cancel: "取消",
  handoff: "交接", execute: "核验材料", deliver: "交付", receive: "接收", review: "复核",
  openIssue: "发起议题", comment: "补充证据", conclude: "结论",
};

function Evidence({ summary }: { summary: RuntimeSummary }) {
  return <>
    {summary.nodeId && <div><dt>节点</dt><dd>{summary.nodeId}</dd></div>}
    {summary.cycle != null && <div><dt>轮次</dt><dd>第 {summary.cycle} 轮
      {summary.planVersion != null && <> · 计划版本 {summary.planVersion}</>}</dd></div>}
    {summary.activities.map(item => <div key={item.activityId + item.attempt}>
      <dt>{kind[item.kind] ?? "操作"}</dt>
      <dd>{outcome[item.status]} · 第 {item.attempt} 次
        <code>{item.receipt || item.activityId}</code>
      </dd>
    </div>)}
    {summary.receipts.map(item => <div key={item.id}>
      <dt>{actions[item.action] ?? "回执"}</dt><dd>{item.late && "迟到回执"}<code>{item.id}</code></dd>
    </div>)}
  </>;
}

export function TaskProgress({ task }: { task: TaskState }) {
  const [open, show] = useState(false);
  const id = useId();
  const { runtime, summary } = task;
  if (!runtime) return null;
  const trigger = summary?.trigger && source[summary.trigger];
  const next = task.attentionReason || task.currentAction || "查看运行记录";
  return <section className={styles.progress} aria-label="任务进展">
    <button className={styles.toggle} aria-expanded={open} aria-controls={id} onClick={() => show(!open)}>
      <TaskStatusCapsule task={task} label={actual[runtime.actual]} />
      <span className={styles.action}>{next}</span>
      <ChevronDown size={16} aria-hidden="true" />
    </button>
    {open && <dl id={id} className={styles.records}>
      <div><dt>来源</dt><dd>{business[runtime.business]}{trigger && " · " + trigger}</dd></div>
      <div><dt>当前</dt><dd>{next}</dd></div>
      {summary && <Evidence summary={summary} />}
      <div><dt>运行</dt><dd>版本 {runtime.version}<code>{runtime.runId}</code></dd></div>
    </dl>}
  </section>;
}
