// 人工接管按操作时的任务版本提交，停止和归还以服务端回执为准。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { Button, Popconfirm, Radio, Space } from "antd";
import { useEffect, useState } from "react";
import type { TaskState } from "../../../services/taskService";
import { postRuntime, type ControlResult, type RuntimeControl } from "../../../services/runtimeService";

const activityStatus = { running: "执行中", unknown: "结果未知", stopped: "已停止" };
type Action = "inspect" | "takeover" | "return" | "resume" | "emergency" | "disable" | "pause";
type Target = Pick<RuntimeControl, "scope" | "taskId" | "agentId" | "activityId">;
type Props = { task: TaskState; offline?: boolean };
type Command = { target: Target; disabled: boolean; submit: (action: Action, controlId?: string) => void };

function summary(control?: RuntimeControl) {
  if (!control) return "当前范围没有生效的控制";
  if (control.status === "released") return "控制已解除";
  if (control.status === "unknown") return "仍有外部影响待核对";
  if (control.status === "requesting") return control.action === "takeover" ? "已请求接管，等待停止回执" : "已请求停止，等待回执";
  return control.summary;
}

function rangeOf(target: Target) {
  if (target.scope === "activity") return "当前活动 " + target.activityId;
  if (target.scope === "global") return "本机全部任务";
  if (target.scope === "agent") return "当前主体 " + target.agentId + " 的全部任务";
  return "当前任务";
}

function StopActions({ target, disabled, submit }: Command) {
  const range = rangeOf(target);
  return <>
    {target.scope === "task" && <Button size="small" disabled={disabled} onClick={() => submit("takeover")}>接管任务</Button>}
    {target.scope === "activity" && <Button size="small" disabled={disabled} onClick={() => submit("pause")}>暂停活动</Button>}
    {!target.taskId && <Popconfirm title={"将停用" + range + "，并阻止新任务启动。"} okText="确认停用" cancelText="返回"
      disabled={disabled} onConfirm={() => submit("disable")}>
      <Button size="small" aria-label="停用" disabled={disabled}>停用</Button>
    </Popconfirm>}
    <Popconfirm title={"将紧停" + range + "，请核对影响范围。"} okText="确认紧停" cancelText="返回"
      disabled={disabled} onConfirm={() => submit("emergency")}>
      <Button size="small" danger disabled={disabled}>紧急停止</Button>
    </Popconfirm>
  </>;
}

function Release({ control, ...command }: Command & { control: RuntimeControl }) {
  const { target, disabled, submit } = command;
  const names = { emergency: "解除紧停", disable: "解除停用", takeover: "归还控制", pause: "解除暂停", cancel: "取消" };
  const release = () => submit(control.action === "takeover" ? "return" : "resume", control.id);
  const label = names[control.action];
  if (target.scope === "task" && control.status === "stopped") {
    return <Button size="small" disabled={disabled} onClick={release}>{label}</Button>;
  }
  const title = control.status === "unknown" ? "外部结果仍未知，解除控制后仍需核对原操作。"
    : "确认对" + rangeOf(target) + label + "？可能恢复符合条件的任务。";
  return <Popconfirm title={title}
    okText="确认解除" cancelText="返回" disabled={disabled} onConfirm={release}>
    <Button size="small" disabled={disabled}>{label}</Button>
  </Popconfirm>;
}

function ControlAction({ control, ...command }: Command & { control?: RuntimeControl }) {
  const { target } = command;
  if (!control || control.status === "released") return <StopActions {...command} />;
  if (control.scope !== target.scope) return <span>请在对应的控制范围核对和解除。</span>;
  if (control.action === "cancel" || control.status === "requesting") return null;
  return <Release {...command} control={control} />;
}

function ControlPane({ task, target, offline }: Props & { target: Target }) {
  const [result, setResult] = useState<ControlResult>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(action: Action, controlId?: string, signal?: AbortSignal) {
    setBusy(true);
    setError("");
    const expectedVersion = action === "inspect" || !target.taskId ? undefined : task.runtime?.version;
    try {
      const payload = { action, ...target, expectedVersion, controlId };
      const data = await postRuntime<ControlResult>("control", payload, signal);
      if (!signal?.aborted) setResult(data);
    } catch (failure) {
      if (!signal?.aborted) setError(failure instanceof Error ? failure.message : "请核对控制状态");
    } finally { if (!signal?.aborted) setBusy(false); }
  }
  useEffect(() => {
    const controller = new AbortController();
    void submit("inspect", undefined, controller.signal);
    return () => controller.abort();
  }, [task.id]);
  return <section aria-label="控制回执">
    {result && <p role="status">{summary(result.control)}</p>}
    {result?.inFlight.map(row => <p key={row.activityId}>{row.activityId} · {activityStatus[row.status]}</p>)}
    {error && <p role="alert">{error}</p>}
    <Space wrap>
      <Button type="text" size="small" loading={busy} onClick={() => void submit("inspect")}>刷新控制状态</Button>
      {result && <ControlAction target={target} control={result.control} disabled={Boolean(offline || busy || !task.serviceGeneration)} submit={submit} />}
    </Space>
  </section>;
}

function targetOf(scope: string, task: TaskState): Target {
  if (scope === "agent") return { scope, agentId: task.runtime!.agentId };
  if (scope === "global") return { scope };
  if (scope === "task") return { scope, taskId: task.id };
  return { scope: "activity", taskId: task.id, activityId: scope.slice("activity:".length) };
}

function activityOptions(task: TaskState, selected?: string) {
  const state = task.autonomy;
  const rows = [...state?.modelActivities ?? [], ...state?.jobActivities ?? []];
  const active = rows.filter(row => row.status === "running" || row.status === "unknown");
  const keys = new Set(active.map(row => row.activityId));
  if (selected) keys.add(selected);
  return Array.from(keys, id => ({ value: "activity:" + id, label: "活动 " + id }));
}

export function RuntimeControls(props: Props) {
  const [scope, setScope] = useState("task");
  const target = targetOf(scope, props.task);
  return <>
    <Radio.Group size="small" aria-label="控制范围" value={scope} onChange={event => setScope(event.target.value)}
      options={[{ value: "task", label: "当前任务" }, { value: "agent", label: "当前主体" },
        { value: "global", label: "本机全局" }, ...activityOptions(props.task, target.activityId)]} />
    <ControlPane key={scope} {...props} target={target} />
  </>;
}
