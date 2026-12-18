/* 登录网关后的移动工作区展示、命令与重连均从公开 HTTP 和 SSE 观察。
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */
// @vitest-environment jsdom
import { afterEach, vi } from "vitest";
import { render, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { saveGatewaySettings } from "./lib/gateway";
import App from "./App";
import "./components/ChatPanel";

const runtime = {
  schemaVersion: 1, agentId: "local", runId: "run-a", workflowId: "study", goalId: "goal-a",
  business: "research", version: 4, generation: 1, actual: "waiting", desired: "active",
};
export const current = {
  id: "a", sessionId: "s", cwd: "/Work/Test", title: "核对样本", source: "task",
  status: "waiting_input", phase: "verifying", currentAction: "等待确认对照组", runtime,
  pendingApprovalIds: [], activeToolNames: [], lastEventSeq: 17, updatedAt: new Date().toISOString(),
  summary: { cycle: 3, nodeId: "sample-2", planVersion: 4, receipts: [], activities: [
    { activityId: "job-2", kind: "job", attempt: 1, status: "succeeded", receipt: "result-219" },
  ] },
};

export function workspace(rejectSend = false, authError = false, initial = current, others: typeof current[] = []) {
  saveGatewaySettings({ baseUrl: "https://fixture.test", token: crypto.randomUUID() });
  let tasks = [{ ...initial, title: "旧清单" }, ...others];
  let message: (event: MessageEvent<string>) => void;
  vi.stubGlobal("EventSource", class {
    set onmessage(callback: typeof message) { message = callback; }
    close() {}
  });
  const summary = (next: typeof tasks) => {
    tasks = next;
    message(new MessageEvent("message", { data: JSON.stringify({ type: "task_snapshot", tasks }) }));
  };
  HTMLElement.prototype.scrollTo = vi.fn();
  const writes: Record<string, unknown>[] = [];
  const reads: string[] = [];
  let detail = initial;
  let stream: ReadableStreamDefaultController<Uint8Array>;
  const record = (init: RequestInit) => {
    const data = JSON.parse(String(init.body));
    writes.push(data);
    if (rejectSend) return Response.json({ error: "未取得提交回执" }, { status: 502 });
    if (init.method === "PATCH") {
      detail = { ...detail, title: String(data.name) };
      return Response.json({ task: detail });
    }
    return Response.json({ ok: true });
  };
  vi.stubGlobal("fetch", async (address: string, init?: RequestInit) => {
    const url = new URL(address);
    if (init?.method === "POST" || init?.method === "PATCH") return record(init);
    reads.push(url.pathname + url.search);
    if (url.pathname === "/health") return Response.json({ ok: true, upstream: { reachable: true } });
    if (url.pathname === "/api/health") return authError
      ? Response.json({ error: "凭据失效" }, { status: 401 })
      : Response.json({ ok: true, runtimeGeneration: 8 });
    if (url.pathname === "/api/tasks") return Response.json({ tasks, total: tasks.length });
    if (url.pathname === "/api/tasks/a") return Response.json({ task: detail });
    if (url.pathname.endsWith("/conversation")) return Response.json({ context: { messages: [{ role: "user", content: "复核" }] } });
    if (url.pathname.endsWith("/events")) {
      const body = new ReadableStream<Uint8Array>({ start(controller) { stream = controller; } });
      return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
    }
    return Response.json({ modelList: [], interventions: [] });
  });
  const user = userEvent.setup();
  render(<App />);
  const publish = (next: typeof current) => {
    detail = next;
    const event = { taskId: next.id, type: "runtime_checkpoint", seq: next.lastEventSeq, data: next.runtime };
    const frame = "id: " + event.seq + "\ndata: " + JSON.stringify(event) + "\n\n";
    stream.enqueue(new TextEncoder().encode(frame));
  };
  return { user, writes, reads, publish, summary };
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
