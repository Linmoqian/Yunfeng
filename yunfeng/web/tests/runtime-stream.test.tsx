// 通过会话聚焦面板观察服务换代、快照、订阅和人工操作。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App } from "antd";
import { afterEach, expect, test, vi } from "vitest";
import { TaskFocusPanel } from "../src/features/workbench/TaskFocusPanel";
import type { TaskState } from "../src/services/taskService";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); sessionStorage.clear(); });
const stamp = "2026-12-17T10:00:00.000Z";
function task(id = "one", reason = "已有快照", seq = 50): TaskState {
  return {
    id, sessionId: "session-" + id, mode: "research", createdAt: stamp, updatedAt: stamp,
    title: "压缩任务", status: "waiting_input", currentAction: reason, pendingApprovalIds: [], lastEventSeq: seq,
    runtime: { agentId: "local", runId: "run-" + id, workflowId: "flow-" + id, version: seq, generation: 4, actual: "paused" },
    autonomy: { phase: "PAUSED", goal: "压缩", reason, cycle: 2, maxCycles: 20 },
  } as TaskState;
}

class Source {
  onmessage?: (event: MessageEvent) => void;
  onopen?: () => void;
  onerror?: () => void;
  closed = false;
  constructor(readonly url: string) { sources.push(this); }
  close() { this.closed = true; }
  emit(data: unknown) { this.onmessage?.(new MessageEvent("message", { data: JSON.stringify(data) })); }
}
const sources: Source[] = [];

function workspace(snapshot = task("one", "待核对数据", 58), interventions: unknown[] = []) {
  sources.length = 0;
  vi.stubGlobal("EventSource", Source);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  const state = { generation: 5, snapshot, interventions };
  const requests: string[] = [];
  const writes: Array<{ path: string; body: unknown }> = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    requests.push(path);
    if (init?.method === "POST") writes.push({ path, body: JSON.parse(String(init.body)) });
    if (path === "/api/health") return Response.json({ ok: true, runtimeGeneration: state.generation });
    if (path === "/api/tasks/" + state.snapshot.id) return Response.json({ task: state.snapshot });
    return Response.json({ context: { messages: [] }, interventions: state.interventions, ok: true });
  });
  const panel = (value: TaskState) => <App><TaskFocusPanel task={value} sessions={[]} onTaskUpdated={() => {}} /></App>;
  const view = render(panel(task()));
  return { state, writes, requests, switchTo: (value: TaskState) => view.rerender(panel(value)) };
}

test("先核对服务代次和当前任务快照，再订阅新增事件", async () => {
  const { requests } = workspace();
  expect(sources).toHaveLength(0);
  await waitFor(() => expect(sources).toHaveLength(1));
  expect(requests).toContain("/api/health");
  expect(requests).toContain("/api/tasks/one");
  expect(screen.getByRole("note").textContent).toContain("待核对数据");
  act(() => sources[0].onopen?.());
  act(() => sources[0].emit({ taskId: "one", type: "task_updated", seq: 59, data: task("one", "等待新样本", 59) }));
  expect(screen.getByRole("note").textContent).toContain("等待新样本");
});

test("断线重新核对快照和代次，旧连接迟到的消息不覆盖新进度", async () => {
  const { state, writes } = workspace();
  await waitFor(() => expect(sources).toHaveLength(1));
  const first = sources[0];
  act(() => first.onopen?.());
  state.snapshot = task("one", "已检查新数据", 75);
  state.generation++;
  act(() => first.onerror?.());
  expect(first.closed).toBe(true);
  await waitFor(() => expect(sources).toHaveLength(2), { timeout: 3000 });
  const next = sources[1];
  expect(next.url).toContain("afterSeq=75");
  act(() => next.onopen?.());
  act(() => first.emit({ taskId: "one", type: "task_updated", seq: 90, data: task("one", "不应出现", 90) }));
  expect(screen.getByRole("note").textContent).toContain("已检查新数据");
  expect(writes).toEqual([]);
});

test("离线时保留补充草稿，重连只允许工程师主动提交并携带最新代次", async () => {
  const { state, writes } = workspace();
  await waitFor(() => expect(sources).toHaveLength(1));
  const first = sources[0];
  act(() => first.onopen?.());
  fireEvent.change(screen.getByLabelText("输入消息"), { target: { value: "补充目标" } });
  state.generation++;
  act(() => first.onerror?.());
  const send = () => screen.getByLabelText("发送消息") as HTMLButtonElement;
  expect(send().disabled).toBe(true);
  expect((screen.getByText("继续").closest("button") as HTMLButtonElement).disabled).toBe(true);
  fireEvent.keyDown(screen.getByLabelText("输入消息"), { key: "Enter", keyCode: 13 });
  expect(writes).toEqual([]);
  await waitFor(() => expect(sources).toHaveLength(2), { timeout: 3000 });
  act(() => sources[1].onopen?.());
  expect(writes).toEqual([]);
  expect((screen.getByLabelText("输入消息") as HTMLTextAreaElement).value).toBe("补充目标");
  fireEvent.click(send());
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0]).toMatchObject({ path: "/api/tasks/one/commands",
    body: { type: "prompt", message: "补充目标", expectedGeneration: 6, idempotencyKey: expect.any(String) } });
});

test("当前有效审批去重、按身份提交，断线时不能授权", async () => {
  const request = { id: "active", status: "pending", title: "执行科研计划", kind: "confirm" };
  const current = task();
  current.status = "waiting_approval";
  current.pendingApprovalIds = [request.id];
  current.autonomy!.approvalId = request.id;
  const { writes } = workspace(current, [request, request, { ...request, id: "stale", title: "已失效的请求" }]);
  await waitFor(() => expect(sources).toHaveLength(1));
  act(() => sources[0].onopen?.());
  await screen.findByText("执行科研计划");
  expect(screen.queryByText("已失效的请求")).toBeNull();
  expect(screen.getByText("待处理 1")).toBeTruthy();
  act(() => sources[0].onerror?.());
  expect((screen.getByText("允许一次").closest("button") as HTMLButtonElement).disabled).toBe(true);
  await waitFor(() => expect(sources).toHaveLength(2), { timeout: 3000 });
  act(() => sources[1].onopen?.());
  fireEvent.click(screen.getByText("允许一次"));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0]).toMatchObject({ path: "/api/tasks/one/interventions/active",
    body: { decision: "approve", expectedGeneration: 5, idempotencyKey: expect.any(String) } });
  await waitFor(() => expect(screen.queryByText("待处理 1")).toBeNull());
});

test("仅有检查点也更新进度，重复事件和错任务不影响会话", async () => {
  const { state, requests } = workspace();
  await waitFor(() => expect(sources).toHaveLength(1));
  const source = sources[0];
  act(() => source.onopen?.());
  state.snapshot = task("one", "报告已校验", 61);
  state.snapshot.runtime!.generation = state.generation;
  const checkpoint = { taskId: "one", type: "runtime_checkpoint", seq: 61, data: state.snapshot.runtime };
  act(() => { source.emit(checkpoint); source.emit(checkpoint); });
  await waitFor(() => expect(screen.getByRole("note").textContent).toContain("报告已校验"));
  expect(requests.filter(path => path === "/api/tasks/one")).toHaveLength(2);
  act(() => source.emit({ taskId: "one", type: "task_updated", seq: 61, data: task("one", "同序号旧消息", 61) }));
  act(() => source.emit({ taskId: "other", type: "task_updated", seq: 67, data: task("other", "来自其他任务", 67) }));
  expect(screen.getByRole("note").textContent).toContain("报告已校验");
});

test("回到原任务列出离开后轮次、待办和下一步，任务切换不会串用进度", async () => {
  const { state, switchTo } = workspace();
  await waitFor(() => expect(sources).toHaveLength(1));
  act(() => sources[0].onopen?.());
  state.snapshot = task("two", "另一份输入", 96);
  switchTo(task("two"));
  await waitFor(() => expect(sources).toHaveLength(2));
  act(() => sources[1].onopen?.());
  expect(screen.queryByLabelText("离开期间的变化")).toBeNull();
  state.snapshot = task("one", "等待新数据", 88);
  state.snapshot.autonomy!.cycle = 4;
  switchTo(state.snapshot);
  await waitFor(() => expect(sources).toHaveLength(3));
  act(() => sources[2].onopen?.());
  const summary = await screen.findByLabelText("离开期间的变化");
  expect(summary.textContent).toContain("第 2 轮到第 4 轮");
  expect(summary.textContent).toContain("等待新数据");
  expect(summary.textContent).toContain("补充目标或继续");
  expect(summary.textContent).not.toContain("另一份输入");
  fireEvent.click(screen.getByLabelText("已读"));
  expect(screen.queryByLabelText("离开期间的变化")).toBeNull();
});

test("团队正式派工只读展示委派、交接与复核，不透出材料或开放普通命令", async () => {
  const current = task();
  current.mode = "development";
  delete current.autonomy;
  current.runtime!.business = "team";
  current.assignment = {
    assignmentId: "assignment-1", memberId: "worker-a", status: "disputed",
    execution: { id: "execution-1", ownerId: "worker-b", generation: 2 },
    ancestry: [{ taskId: "parent-task", executionId: "parent-execution", generation: 1 }],
    proposal: { reviewerId: "reviewer-a", materials: [{ name: "不可见文件" }] },
    receipts: [{ id: "takeover-1", action: "handoff", memberId: "manager", evidence: "不可见正文" },
      { id: "escalate-1", action: "escalate", memberId: "reviewer-a" }],
    previousIssues: [{ id: "meeting-0", kind: "meeting", supersededBy: "takeover-1", content: "不可见会议" }],
    issue: { id: "issue-1", kind: "dispute", notes: [{ position: "不可见评议" }],
      escalation: { by: "reviewer-a", to: "manager", at: "2026-12-17T10:00:00Z", reason: "不可见原因" } },
  };
  const { writes } = workspace(current);
  await waitFor(() => expect(sources).toHaveLength(1));
  act(() => sources[0].onopen?.());
  await screen.findByText("正式派工 · 复核有争议");
  expect(screen.queryByLabelText("发送消息")).toBeNull();
  fireEvent.click(screen.getByLabelText("团队派工详情"));
  const view = await screen.findByLabelText("委派与交接");
  expect(view.textContent).toContain("parent-task");
  expect(view.textContent).toContain("当前负责人 · worker-b");
  expect(view.textContent).toContain("复核人 · reviewer-a");
  expect(view.textContent).toContain("办理交接 · manager");
  expect(view.textContent).toContain("会议记录 · meeting-0");
  expect(view.textContent).toContain("交接回执 · takeover-1");
  expect(view.textContent).toContain("争议记录 · issue-1");
  expect(view.textContent).toContain("reviewer-a 提请 manager 处理");
  expect(view.textContent).not.toContain("不可见");
  expect(writes).toEqual([]);
});

test("浏览器关闭标签后重新打开同一任务能看到离开摘要，本地只留下没有材料的统计", async () => {
  workspace(task("one", "原始研究内容", 58));
  await waitFor(() => expect(sources).toHaveLength(1));
  act(() => sources[0].onopen?.());
  cleanup();
  sessionStorage.clear();
  const latest = task("one", "报告验收完成", 73);
  latest.status = "completed";
  latest.autonomy!.phase = "COMPLETED";
  latest.autonomy!.cycle = 5;
  workspace(latest);
  await waitFor(() => expect(sources).toHaveLength(1));
  act(() => sources[0].onopen?.());
  const summary = await screen.findByLabelText("离开期间的变化");
  expect(summary.textContent).toContain("第 2 轮到第 5 轮");
  expect(summary.textContent).toContain("查看验收与交付");
  expect(JSON.stringify(localStorage)).not.toMatch(/压缩|原始研究内容|报告验收完成|session-one/);
});

test("等待状态一眼可见，本轮详情与运行详情分开，原因显示一次并给出剩余额度", async () => {
  const current = task("one", "等待外部样本", 72);
  current.autonomy!.phase = "WAITING";
  current.autonomy!.decision = {
    nodes: [], horizon: [], mission: { id: "mission", objective: "比较样本" },
    budget: { spent: 0, limit: 3 }, reason: "等待外部样本",
  };
  workspace(current);
  await waitFor(() => expect(sources).toHaveLength(1));
  act(() => sources[0].onopen?.());
  expect(screen.getByRole("note").textContent).toContain("等待外部样本");
  expect(screen.getByRole("button", { name: "本轮详情" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "运行详情" }));
  const content = await screen.findByLabelText("任务运行记录");
  expect(content.textContent?.split("等待外部样本")).toHaveLength(2);
  expect(content.textContent).toContain("决策预算已用 0 / 3，剩余 3");
});

async function approvePlan(risk: "R1" | "R3", level: "L2" | "L3") {
  const current = task();
  current.pendingApprovalIds = ["act"];
  current.status = "waiting_approval";
  current.runtime!.business = "research";
  current.autonomy!.approvalId = "act";
  current.autonomy!.approvalScope = { digest: "payload-8", risk };
  current.autonomy!.authority = { level, uses: ["read", "process", "persist", "model"] };
  const { writes } = workspace(current, [{ id: "act", kind: "confirm", title: "执行科研计划", status: "pending", message: "核对实验文件" }]);
  await waitFor(() => expect(sources).toHaveLength(1));
  act(() => sources[0].onopen?.());
  await screen.findByText("允许一次");
  return writes;
}

test("有界信任必须在 L3 低风险计划中单独选择，绑定当前摘要、次数、期限和服务代次", async () => {
  const writes = await approvePlan("R1", "L3");
  fireEvent.click(screen.getByRole("button", { name: "设置本任务信任" }));
  expect(screen.getByText(/含本次/)).toBeTruthy();
  const allow = screen.getByRole("button", { name: "允许本次并信任" }) as HTMLButtonElement;
  expect(allow.disabled).toBe(true);
  const expiresAt = "2098-04-02T17:40";
  fireEvent.change(screen.getByLabelText("最多允许次数"), { target: { value: "3" } });
  fireEvent.change(screen.getByLabelText("信任到期"), { target: { value: expiresAt } });
  expect(writes).toEqual([]);
  fireEvent.click(allow);
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0]).toEqual({ path: "/api/tasks/one/interventions/act", body: {
    decision: "approve", expectedGeneration: 5, idempotencyKey: expect.any(String),
    trust: { digest: "payload-8", maxUses: 3, expiresAt: new Date(expiresAt).toISOString() },
  } });
});

test("高风险或权限不足没有信任选项，单次选择不携带信任", async () => {
  for (const [risk, level] of [["R3", "L3"], ["R1", "L2"]] as const) {
    const writes = await approvePlan(risk, level);
    expect(screen.queryByRole("button", { name: "设置本任务信任" })).toBeNull();
    fireEvent.click(screen.getByText("允许一次"));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].body).toEqual({ decision: "approve", expectedGeneration: 5, idempotencyKey: expect.any(String) });
    cleanup();
  }
});
