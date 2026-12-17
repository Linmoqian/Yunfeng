// 区分正式任务与未激活的探索建议。只在明确选择后为候选创建独立目标。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { Button } from "antd";
import { useState } from "react";
import { postRuntime } from "../../../services/runtimeService";
import type { ResearchCondition, TaskState } from "../../../services/taskService";
import { briefLabels } from "./ResearchGoalPreview";
import { ContinuationRecord } from "./ContinuationRecord";

type Props = { task: TaskState; offline?: boolean };
const endings = { manual: "本次手动结束", cancelled: "任务已取消", verified: "原目标已验收" };
const sources = { explore: "独立探索", maintenance: "定期维护", branch: "独立分支" };

function GoalSource({ state }: { state: NonNullable<TaskState["autonomy"]> }) {
  const parent = state.origin;
  if (!parent) return <strong>工程师正式任务 · {state.goal}</strong>;
  return <>
    <strong>{sources[parent.kind]} · 第 {parent.ordinal} 次 · {state.goal}</strong>
    <p>父任务 · {parent.parentTaskId}</p>
    <p>根任务 · {parent.rootTaskId}</p>
  </>;
}

function rule(value: ResearchCondition) {
  if (value.kind === "file_exists") return "文件存在 · " + value.path;
  return value.path + " · " + value.key + " " + value.operator + " " + value.value;
}

function Candidate({ task, offline }: Props) {
  const item = task.autonomy!.suggestion!;
  const [id, setId] = useState(item.activatedTaskId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function activate() {
    setError(""); setBusy(true);
    try {
      const result = await postRuntime<{ taskId: string }>("goals",
        { action: "activate", taskId: task.id, expectedVersion: task.runtime!.version });
      setId(result.taskId);
    } catch (e) { setError(e instanceof Error ? e.message : "激活失败，请核对最新记录"); }
    finally { setBusy(false); }
  }
  return <section>
    <strong>{id ? "后续目标" : "探索候选"} · {item.objective}</strong>
    <p>{item.value} · 预计成本 {item.cost}</p>
    <p>{rule(item.condition)}</p>
    <p>来源 · {item.source} · {item.evidenceJobId}</p>
    {id && <p role="status">已激活独立任务 · {id}</p>}
    {item.reason && <p>暂不可执行 · {item.reason}</p>}
    {!id && !item.reason && <Button size="small" onClick={activate}
      disabled={offline || !task.serviceGeneration} loading={busy}>另建并激活</Button>}
    {error && <p role="alert">{error}</p>}
  </section>;
}

export function GoalRecord({ task, offline }: Props) {
  const state = task.autonomy!;
  const mission = state.decision?.mission;
  return <section aria-label="目标与来源">
    <GoalSource state={state} />
    {state.termination && <p>{endings[state.termination.kind]} · {state.termination.at}</p>}
    {Object.entries(mission?.brief ?? {}).map(([field, value]) =>
      <p key={field}>{briefLabels[field as keyof typeof briefLabels]} · {value}</p>)}
    {mission?.condition && <p>验收条件 · {rule(mission.condition)}</p>}
    {state.continuation && <ContinuationRecord task={task} offline={offline} />}
    {state.suggestion && <Candidate task={task} offline={offline} />}
  </section>;
}
