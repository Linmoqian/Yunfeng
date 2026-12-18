// 在当前审批中显式指定单任务信任次数与期限。普通批准与拒绝不携带信任。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { Button, Collapse, Input, InputNumber, Space } from "antd";
import { useState } from "react";
import type { TaskState, TrustRequest } from "../../../services/taskService";
import type { ApprovalInfo } from "./ConversationLog";

function eligible(task: TaskState | null) {
  const state = task?.autonomy;
  if (!state?.authority || !state.approvalScope) return;
  if (!["L3", "L4", "L5"].includes(state.authority.level)) return;
  if (!["R0", "R1", "R2"].includes(state.approvalScope.risk)) return;
  return state;
}

function scope(task: TaskState | null) {
  const state = eligible(task);
  if (!state || state.plan?.fileRetry || state.plan?.pendingPublication) return;
  if (state.jobActivities?.some(row => row.status === "unknown")) return;
  if (!state.approvalId || !task?.pendingApprovalIds.includes(state.approvalId)) return;
  return state;
}

export function scopedApprovals(task: TaskState | null, rows: ApprovalInfo[]) {
  const state = scope(task);
  return rows.map(row => ({
    ...row, trustDigest: row.kind === "confirm" && row.requestId === state?.approvalId ? state.approvalScope?.digest : undefined,
  }));
}

type Props = { busy: boolean; digest?: string; onApprove: (value: TrustRequest) => void };

function Limits({ busy, digest, onApprove }: Props & { digest: string }) {
  const [maxUses, setMaxUses] = useState<number | null>(null);
  const [expires, setExpires] = useState("");
  const ready = maxUses !== null && maxUses >= 1 && maxUses <= 1000 && Date.parse(expires) > Date.now();
  function submit() {
    if (!ready || busy) return;
    onApprove({ digest, maxUses, expiresAt: new Date(expires).toISOString() });
  }
  return <>
    <p>仅限本任务内完全相同的计划，含本次。到期或对象变化后需重新审批。</p>
    <Space wrap>
      <InputNumber aria-label="最多允许次数" placeholder="最多次数" value={maxUses} min={1} max={1000}
        precision={0} disabled={busy} onChange={setMaxUses} />
      <Input aria-label="信任到期" type="datetime-local" value={expires} disabled={busy} onChange={e => setExpires(e.target.value)} />
      <Button onClick={submit} disabled={busy || !ready}>允许本次并信任</Button>
    </Space>
  </>;
}

export function TrustApproval({ busy, digest, onApprove }: Props) {
  if (!digest) return null;
  return <Collapse size="small" ghost items={[{ key: digest, label: "设置本任务信任",
    children: <Limits busy={busy} digest={digest} onApprove={onApprove} /> }]} />;
}
