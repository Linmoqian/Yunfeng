// 展开后读取同一任务版本下的决策和用量账单，只展示活动身份与回执摘要。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { useEffect, useState } from "react";
import type { TaskState, ModelActivity, JobActivity } from "../../../services/taskService";
import { loadBudget, type RuntimeBudget, type Counter, type SharedBudget } from "../../../services/runtimeService";

import { BudgetAdjustment, counters, fields, scopes } from "./BudgetAdjustment";
import { JobReview } from "./JobReview";
const states = { running: "进行中", succeeded: "成功", failed: "失败", cancelled: "已取消", unknown: "结果待核对" };
const kinds = { job: "作业", tool: "工具", file: "文件", hardware: "硬件", remote: "远程" };

function CounterLine({ name, usage }: { name: string; usage?: Counter }) {
  if (!usage) return null;
  return <p>{name} · 已用 {usage.used}，预留 {usage.reserved}，待核对 {usage.unknown}
    {usage.remaining !== undefined && <>，剩余 {usage.remaining}</>}</p>;
}

function SharedLines({ row }: { row: SharedBudget }) {
  const label = scopes[row.scope];
  return fields.filter(key => row[key]?.limit !== undefined).map(key =>
    <CounterLine key={key} name={label + " · " + counters[key]} usage={row[key]} />);
}

function Ledger({ value }: { value: RuntimeBudget }) {
  return <>
    {fields.map(key => <CounterLine key={key} name={counters[key]} usage={value[key]} />)}
    {value.shared?.map(row => <SharedLines key={row.scope} row={row} />)}
    {value.money.status !== "none" && <p>费用未知 · {value.money.unknownAttempts} 次调用缺少可靠计价</p>}
    {value.deadline && <p>截止时间 · {new Date(value.deadline).toLocaleString()}</p>}
  </>;
}

function Receipt({ row }: { row: ModelActivity | JobActivity }) {
  const elapsed = row.completedAt ? Date.parse(row.completedAt) - Date.parse(row.startedAt) : undefined;
  return <article>
    <strong>{row.kind === "model" ? row.model.provider + " / " + row.model.modelId : kinds[row.kind]} · {states[row.status]}</strong>
    <p>第 {row.attempt} 次尝试{elapsed !== undefined && elapsed >= 0 && <> · {elapsed} ms</>}</p>
    {row.kind === "model" ? <p>模型令牌 · {row.usage?.totalTokens ?? "未回报"}</p> : <p>作业 {row.jobId}</p>}
    <p>活动 <code>{row.activityId}</code> · 尝试 <code>{row.attemptId}</code></p>
    {row.receipt && /^sha256:[\da-f]{64}$/i.test(row.receipt) && <p>回执 <code>{row.receipt}</code></p>}
  </article>;
}

export function RuntimeUsage({ task, offline }: { task: TaskState; offline?: boolean }) {
  const [budget, setBudget] = useState<RuntimeBudget>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void loadBudget(task, controller.signal).then(setBudget).catch(failure => {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "用量暂不可用");
    });
    return () => controller.abort();
  }, [task.id, task.runtime?.version]);
  const rows = [...task.autonomy?.modelActivities ?? [], ...task.autonomy?.jobActivities ?? []]
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  return <section aria-label="用量和回执明细">
    <JobReview task={task} offline={offline} />
    {error && <p role="alert">{error}</p>}
    {budget && <Ledger value={budget} />}
    {budget && <BudgetAdjustment task={task} budget={budget} />}
    <small>检查点 {task.runtime?.version} · 事件序号 {task.lastEventSeq} · 耗时取自登记和完成时间。</small>
    {rows.map(row => <Receipt key={row.attemptId} row={row} />)}
  </section>;
}
