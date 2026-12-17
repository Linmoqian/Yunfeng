// 按原作业尝试核对未确认的外部影响，仅登记可公开的引用。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { Button, Input, Popconfirm, Space } from "antd";
import { useState } from "react";
import { sendTaskCommand, type JobReviewDecision, type TaskState } from "../../../services/taskService";

const reference = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,95}$/;
const labels = { record: "登记凭据", abandon: "放弃作业", replan: "接受风险并重新规划" };

export function pendingJob(state: NonNullable<TaskState["autonomy"]>) {
  if (state.phase !== "PAUSED") return;
  const id = state.jobId ?? state.lastResult?.job_id;
  const rows = state.jobActivities?.filter(row => row.jobId === id) ?? [];
  if (!rows.some(row => row.status === "unknown")) return;
  const job = rows.find(row => row.kind === "job");
  if (job?.reviews?.at(-1)?.decision !== "replan") return job;
}

type Actions = { disabled: boolean; send: (decision: JobReviewDecision) => Promise<void> };

function ReviewActions({ disabled, send }: Actions) {
  const [evidence, setEvidence] = useState("");
  return <>
    <Input size="small" aria-label="公开凭据引用" disabled={disabled} value={evidence} placeholder="字母、数字及 . _ : -"
      maxLength={96} onChange={e => setEvidence(e.target.value)} />
    <Space wrap>
      <Button size="small" disabled={disabled || !reference.test(evidence)}
        onClick={() => send({ decision: "record", evidence })}>登记凭据</Button>
      <Popconfirm title="仅放弃原作业，不会撤销已经发生的外部影响。" okText="确认放弃" cancelText="返回"
        disabled={disabled} onConfirm={() => send({ decision: "abandon" })}>
        <Button size="small" disabled={disabled}>放弃原作业</Button>
      </Popconfirm>
      <Popconfirm title="原操作可能已生效。继续将重新规划，执行新计划前仍需授权。" okText="接受风险并重新规划" cancelText="返回"
        disabled={disabled} onConfirm={() => send({ decision: "replan", acceptRisk: true })}>
        <Button size="small" danger disabled={disabled}>重新规划</Button>
      </Popconfirm>
    </Space>
  </>;
}

const receipts = {
  record: "已登记引用，外部影响仍待核对。", abandon: "已放弃原作业，外部影响仍待核对。",
  replan: "已请求重新规划，等待新计划。",
};

export function JobReview({ task, offline }: { task: TaskState; offline?: boolean }) {
  const job = pendingJob(task.autonomy!);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  if (!job || task.status !== "waiting_input") return null;
  const { jobId, attemptId } = job;
  const disabled = Boolean(busy || offline || !task.serviceGeneration || status === receipts.replan);
  async function send(choice: JobReviewDecision) {
    setBusy(true); setError(""); setStatus("");
    try {
      await sendTaskCommand(task, { type: "retry", jobReview: { jobId, attemptId, ...choice } });
      setStatus(receipts[choice.decision]);
    } catch (e) { setError(e instanceof Error ? e.message : "请刷新任务并核对原作业"); }
    finally { setBusy(false); }
  }
  return <section aria-label="核对外部影响">
    <strong>原作业 {jobId} · 尝试 {attemptId}</strong>
    <p>外部操作可能已经生效。请先核实回执，只登记可公开编号。</p>
    {job.reviews?.map((row, index) => <p key={index}>{labels[row.decision]} · {row.evidence} · {row.at}</p>)}
    <ReviewActions disabled={disabled} send={send} />
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
