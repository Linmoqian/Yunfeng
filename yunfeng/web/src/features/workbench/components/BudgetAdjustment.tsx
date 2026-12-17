// 调整当前任务已配置的预算限额，追加时只发起单笔审批。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { Button, Collapse, InputNumber, Radio, Space } from "antd";
import { useState } from "react";
import { postRuntime, type RuntimeBudget, type SharedBudget, type BudgetCounters } from "../../../services/runtimeService";
import type { TaskState } from "../../../services/taskService";

export const counters = { requests: "模型请求", tokens: "模型令牌", experiments: "实验", retries: "重试", concurrency: "并发",
  activeMs: "活跃毫秒", writeBytes: "写入字节" };
export const fields = Object.keys(counters) as (keyof typeof counters)[];
export const scopes = { global: "全局共享", agent: "当前主体共享" };

interface Item {
  field: keyof BudgetCounters | "decisionBudget" | "maxCycles"; label: string; from: number;
  scope?: SharedBudget["scope"]; scopeVersion?: number;
}
type Props = { task: TaskState; budget: RuntimeBudget };

function configured(usage: BudgetCounters, shared?: SharedBudget) {
  const prefix = shared ? scopes[shared.scope] : "本任务";
  return fields.flatMap(field => {
    const from = usage[field]?.limit;
    if (from === undefined) return [];
    return [{ field, from, scope: shared?.scope, scopeVersion: shared?.version, label: prefix + " · " + counters[field] }];
  });
}

function items({ task, budget }: Props) {
  const list: Item[] = configured(budget);
  const from = task.autonomy?.decision?.budget.limit;
  if (from !== undefined) list.unshift({ field: "decisionBudget", from, label: "本任务 · 决策预算" });
  const cycles = task.autonomy?.maxCycles;
  if (cycles !== undefined) list.push({ field: "maxCycles", from: cycles, label: "本任务 · 最大轮次" });
  if (task.autonomy?.origin) return list;
  for (const row of budget.shared ?? []) list.push(...configured(row, row));
  return list;
}

function validCycles(limit: number) {
  return Number.isInteger(limit) && limit >= 1 && limit <= 1000;
}

function valid(item: Item, limit: number | null) {
  if (limit === null || limit === item.from || limit < 0) return false;
  if (item.scope && limit < item.from) return false;
  if (item.field === "decisionBudget") return limit > 0 && limit <= 1000;
  if (item.field === "maxCycles") return validCycles(limit);
  return Number.isSafeInteger(limit);
}

function adjustment(task: TaskState, item: Item, limit: number | null) {
  const single = Boolean(task.autonomy?.origin);
  const lower = limit !== null && limit < item.from;
  const disabled = !task.serviceGeneration || !valid(item, limit) || (single && !lower);
  return { reduce: single || lower, disabled };
}

function allowChange(task: TaskState) {
  const state = task.autonomy;
  return task.status === "waiting_input" && state?.phase === "PAUSED" && !state.approvalId && !state.jobId
    && !state.modelActivities?.some(row => row.status === "running");
}

function Edit({ task, item, lock }: { task: TaskState; item: Item; lock: (value: boolean) => void }) {
  const [limit, setLimit] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const decimal = item.field === "decisionBudget";
  const { reduce, disabled } = adjustment(task, item, limit);
  async function submit() {
    const { field, scope, scopeVersion } = item;
    setBusy(true); lock(true); setError("");
    try {
      await postRuntime("tasks/" + encodeURIComponent(task.id) + "/budget", {
        action: reduce ? "reduce" : "requestIncrease", field, limit, scope, scopeVersion, expectedVersion: task.runtime!.version,
      });
      setDone(true);
    } catch (e) { lock(false); setError(e instanceof Error ? e.message : "请核对审批状态"); }
    finally { setBusy(false); }
  }
  if (done) return <p role="status">{reduce ? "预算已下调，请核对后继续。" : "已申请，请在当前任务单独审批。"}</p>;
  return <>
    {reduce && !disabled && <p>下调会使原计划失效，下次继续时重新规划。</p>}
    <Space wrap>
      <InputNumber aria-label="新上限" size="small" placeholder="新上限" value={limit} onChange={setLimit}
        min={0} max={decimal ? 1000 : Number.MAX_SAFE_INTEGER} precision={decimal ? 6 : 0} disabled={busy} />
      <Button size="small" disabled={disabled}
        onClick={submit} loading={busy}>{reduce ? "确认下调" : "申请追加"}</Button>
    </Space>
    {error && <p role="alert">{error}</p>}
  </>;
}

function Adjust(props: Props) {
  const [index, setIndex] = useState(0);
  const [locked, lock] = useState(false);
  if (!allowChange(props.task)) return <p>请先暂停任务，等在途操作和审批结束后再调整。</p>;
  const options = items(props);
  return <>
    {props.task.autonomy?.origin && <p>关联任务仅可下调本任务额度。</p>}
    <Radio.Group disabled={locked} value={index} onChange={event => setIndex(event.target.value)}>
      {options.map((item, i) => <Radio key={i} value={i}>{item.label} · 上限 {item.from}</Radio>)}
    </Radio.Group>
    {options[index] && <Edit key={index} task={props.task} item={options[index]} lock={lock} />}
  </>;
}

export function BudgetAdjustment(props: Props) {
  if (props.task.status === "completed" || props.task.status === "archived") return null;
  return <Collapse ghost size="small" items={[{ key: "adjust", label: "调整预算", children: <Adjust {...props} /> }]} />;
}
