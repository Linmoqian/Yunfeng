// 展示已验收目标的后续权限边界和独立任务记录，提交后等待服务端回报状态。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { Button, Popconfirm, Space } from "antd";
import { useState } from "react";
import { postRuntime } from "../../../services/runtimeService";
import type { TaskState } from "../../../services/taskService";

const modes = { suggest: "仅提建议", explore: "持续探索", maintain: "维持目标" };
const states = { active: "已启用", paused: "已暂停", stopped: "已停止" };
type Props = { task: TaskState; offline?: boolean };

function canManage(task: TaskState) {
  const state = task.autonomy!;
  const policy = state.continuation!;
  return !state.origin && task.status === "completed" && policy.mode !== "suggest" && policy.status !== "stopped";
}

function Actions({ task, offline }: Props) {
  const policy = task.autonomy!.continuation!;
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState("");
  async function issue(action: "pause" | "resume" | "stop") {
    setBusy(true); setError("");
    try {
      await postRuntime("goals", { action, taskId: task.id, expectedVersion: task.runtime!.version });
      setSubmitted(true);
    } catch (e) { setError(e instanceof Error ? e.message : "请核对后续运行状态"); }
    finally { setBusy(false); }
  }
  if (!canManage(task)) return null;
  if (submitted) return <p role="status">已提交，等待任务更新</p>;
  const paused = policy.status === "paused";
  const disabled = offline || busy || !task.serviceGeneration;
  return <>
    <Space wrap>
      <Button size="small" onClick={() => issue(paused ? "resume" : "pause")}
        disabled={disabled} loading={busy}>{paused ? "恢复后续运行" : "暂停后续运行"}</Button>
      <Popconfirm title="停止后无法恢复该授权，将请求暂停关联任务，请核对在途结果。"
        okText="确认停止" cancelText="返回" disabled={disabled} onConfirm={() => issue("stop")}>
        <Button danger size="small" disabled={disabled}>停止后续运行</Button>
      </Popconfirm>
    </Space>
    {error && <p role="alert">{error}</p>}
  </>;
}

export function ContinuationRecord(props: Props) {
  const policy = props.task.autonomy!.continuation!;
  const { maxCycles, requests, experiments, decisionBudget } = policy.perRun;
  return <section aria-label="后续运行">
    <strong>{modes[policy.mode]} · {states[policy.status]}</strong>
    <p>已启动 {policy.runs?.length ?? 0} / {policy.maxRuns} 次 · 到期 {policy.expiresAt}</p>
    <p>单次最多 {maxCycles} 轮、{requests} 次请求、{experiments} 次实验，决策预算 {decisionBudget}</p>
    <p>目录 · {policy.directory}</p>
    {policy.runs?.map(row => <p key={row.taskId}>独立任务 · {row.taskId}</p>)}
    {policy.reason && <p>{policy.reason}</p>}
    <Actions {...props} />
  </section>;
}
