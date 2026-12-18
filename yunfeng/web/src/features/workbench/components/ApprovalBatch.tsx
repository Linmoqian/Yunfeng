// 低风险同范围请求逐项展示。每次勾选均只针对当前读到的审批。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { Button, Checkbox, Space } from "antd";
import { useEffect, useRef, useState } from "react";
import type { TaskState } from "../../../services/taskService";
import { batches, decide, reviewRequests, type Review } from "../approvalBatch";
import { ResearchApprovalPlan } from "./ResearchMessage";

function Row({ row, checked, disabled, toggle }: { row: Review; checked: boolean; disabled: boolean; toggle: () => void }) {
  const { task, request } = row;
  return <article>
    <h4>{task.title} · {task.autonomy?.approvalScope?.risk}</h4>
    <small>{task.cwd} · {task.id}</small>
    <p>{request.title}</p>
    {request.title === "执行科研计划" ? <ResearchApprovalPlan message={request.message} /> : <p>{request.message}</p>}
    {request.impact && <p>{request.impact}</p>}
    <Checkbox checked={checked} disabled={disabled} onChange={toggle} aria-label={"已核对" + task.title}>已核对</Checkbox>
  </article>;
}

function ReviewList({ items, connected, close }: { items: TaskState[]; connected: boolean; close: () => void }) {
  const [rows, setRows] = useState<Review[]>([]);
  const [chosen, setChosen] = useState<Review[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string[]>();
  const [error, setError] = useState("");
  const current = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    current.current = controller;
    void reviewRequests(items, controller.signal).then(list => {
      if (!controller.signal.aborted) setRows(list);
    }).catch(e => {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "请核对最新审批");
    });
    return () => controller.abort();
  }, [items]);
  function toggle(row: Review) {
    setChosen(list => list.includes(row) ? list.filter(value => value !== row) : [...list, row]);
  }
  async function send(decision: "approve" | "reject") {
    setBusy(true);
    setFailed(await decide(chosen, decision, current.current!.signal));
    setBusy(false);
  }
  const locked = busy || !connected || Boolean(failed);
  return <section aria-label="逐项核对">
    {rows.map(row => <Row key={row.task.id} row={row} disabled={locked}
      checked={chosen.includes(row)} toggle={() => toggle(row)} />)}
    {error && <p role="alert">{error}</p>}
    {failed && <p role="status">已处理 {chosen.length - failed.length} 条，待复核 {failed.length} 条</p>}
    {failed?.map((title, index) => <p key={index}>{title} · 请在原任务复核</p>)}
    <Space wrap>
      <Button size="small" disabled={locked || chosen.length < 2} onClick={() => send("approve")}>批准已核对项</Button>
      <Button size="small" disabled={locked || chosen.length < 2} onClick={() => send("reject")}>拒绝已核对项</Button>
      <Button size="small" type="text" disabled={busy} onClick={close}>返回</Button>
    </Space>
  </section>;
}

export function ApprovalBatch({ tasks, connected }: { tasks: TaskState[]; connected: boolean }) {
  const [items, setItems] = useState<TaskState[]>();
  if (items) return <ReviewList items={items} connected={connected} close={() => setItems(undefined)} />;
  return batches(tasks).map(rows => <div key={rows[0].id}>
    <Button type="link" size="small" disabled={!connected} onClick={() => setItems(rows)}>核对同范围请求（{rows.length}）</Button>
    <small>{rows[0].title}</small>
  </div>);
}
