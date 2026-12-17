// 仅按明确查询检索本机项目内的可见记忆，不将记忆正文写入客户端存储。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { Button, Input, Popconfirm } from "antd";
import { useState } from "react";
import { postRuntime } from "../../../services/runtimeService";
import type { TaskState } from "../../../services/taskService";

const scopes = { global: "全局", agent: "主体", task: "任务", project: "项目" };
const states = { observation: "观察", hypothesis: "假设", supported: "有证据支持", verified: "已验证",
  human_confirmed: "人工确认", disputed: "有争议" };
interface Note {
  id: string; version: number; source: string; status: keyof typeof states; scope: keyof typeof scopes;
  subject: string; evidence?: { jobId: string };
}

function MemoryIndex({ note, taskId, disabled }: { note: Note; taskId: string; disabled: boolean }) {
  const [archived, setArchived] = useState<number>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function archive() {
    setError(""); setBusy(true);
    try {
      const { item } = await postRuntime<{ item: { id: string; status: string; version: number } }>("memory",
        { action: "archive", taskId, id: note.id, expectedVersion: note.version });
      if (item.id !== note.id || item.status !== "retired" || item.version <= note.version) throw Error("请重新核对记忆状态");
      setArchived(item.version);
    } catch (e) { setError(e instanceof Error ? e.message : "请核对记忆权限"); }
    finally { setBusy(false); }
  }
  if (archived) return <p role="status">{note.subject}已归档 · v{archived}</p>;
  return <article>
    <strong>{note.subject}</strong>
    <p>{states[note.status]} · {scopes[note.scope]} · v{note.version}</p>
    <p>来源 {note.source}{note.evidence && " · 作业 " + note.evidence.jobId}</p>
    <small>记忆 ID · {note.id}</small>
    {note.source === taskId && <Popconfirm title="归档后停止检索该项，并撤销依赖它的授权。"
      okText="确认归档" cancelText="返回" onConfirm={archive} disabled={disabled || busy}>
      <Button size="small" type="link" aria-label={"归档" + note.subject} disabled={disabled} loading={busy}>归档</Button>
    </Popconfirm>}
    {error && <p role="alert">{error}</p>}
  </article>;
}

export function TaskMemory({ task, offline }: { task: TaskState; offline?: boolean }) {
  const [rows, setRows] = useState<Note[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function search(value: string) {
    const query = value.trim();
    if (!query || busy) return;
    setRows(undefined); setError(""); setBusy(true);
    try {
      const result = await postRuntime<{ items: Note[] }>("memory", { action: "search", purpose: "review", taskId: task.id, query });
      setRows(result.items.filter(row => Object.hasOwn(scopes, row.scope) && Object.hasOwn(states, row.status)));
    } catch (e) { setError(e instanceof Error ? e.message : "请核对记忆权限"); }
    finally { setBusy(false); }
  }
  if (!task.projectKey || task.assignment || task.runtime?.business !== "research") return null;
  const disabled = Boolean(offline || !task.serviceGeneration || busy);
  return <section aria-label="可见记忆">
    <Input.Search size="small" aria-label="查阅任务可见记忆" placeholder="查阅任务可见记忆" maxLength={128}
      enterButton="查询记忆" disabled={disabled} loading={busy} onSearch={search}
      onChange={() => setRows(undefined)} />
    {error && <p role="alert">{error}</p>}
    {rows?.length === 0 && <p>未找到可见记忆</p>}
    {rows?.map(note => <MemoryIndex key={note.id} note={note} taskId={task.id} disabled={disabled} />)}
  </section>;
}
