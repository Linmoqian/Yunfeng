// 通过工作台公开交互核对主体身份、记忆权限及停止控制。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { cleanup, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { details, research, stamp } from "./runtime-workbench-lab";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test("接管核对使用当前任务版本，在途请求不报停止，归还需原控制回执", { timeout: 12000 }, async () => {
  const writes: unknown[] = [];
  const target = { scope: "task", taskId: "task-a" };
  const control = { id: "hold-1", ...target, action: "takeover", summary: "任务由你控制" };
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    expect(path).toBe("/api/runtime/control");
    const request = JSON.parse(String(init?.body));
    writes.push(request);
    if (writes.length === 1) return Response.json({ inFlight: [] });
    const status = request.action === "inspect" ? "stopped" : request.action === "return" ? "released" : "requesting";
    return Response.json({ control: { ...control, status }, inFlight: [] });
  });
  const { user } = await details({ ...research(), serviceGeneration: 4 });
  await user.click(screen.getByRole("button", { name: "运行控制" }));
  await user.click(await screen.findByRole("button", { name: "接管任务" }));
  expect(await screen.findByText("已请求接管，等待停止回执")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "归还控制" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "刷新控制状态" }));
  await user.click(await screen.findByRole("button", { name: "归还控制" }));
  expect(await screen.findByText("控制已解除")).toBeTruthy();
  expect(writes).toEqual([
    { ...target, action: "inspect" }, { ...target, action: "takeover", expectedVersion: 8 },
    { ...target, action: "inspect" }, { ...target, action: "return", controlId: "hold-1", expectedVersion: 8 },
  ]);
});

test("主体档案仅展示当前项目和关联身份，区分声明、待核验资源与任务实际授权", async () => {
  const value = research();
  value.autonomy!.authority = { level: "L3", uses: ["read", "model", "process", "persist"] };
  value.memoryUse = [{ id: "memory-1", scope: "project", source: "source-task", version: 3 }];
  const calls: unknown[] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    calls.push({ path, body: JSON.parse(String(init?.body)) });
    const declarations = [
      { kind: "goal", ref: "review", version: 2 }, { kind: "subscription", ref: "file-watch", version: 1 },
      { kind: "resource", ref: "project-data", version: 3 },
    ];
    const common = { source: "local_registration", activation: "on_demand", version: 1, declarations,
      memberships: [{ teamId: "无权查看的团队" }], availability: [{ kind: "resource", ref: "project-data", status: "unverified" }] };
    return Response.json({ agents: [{ ...common, id: "other", name: "其他主体" }, { ...common, id: "agent-a", name: "单项复核" }] });
  });
  const { user } = await details({ ...value, serviceGeneration: 4 });
  expect(calls).toEqual([]);
  await user.click(screen.getByRole("button", { name: "Agent 与授权" }));
  expect(await screen.findByText(/单项复核/)).toBeTruthy();
  expect(calls).toEqual([{ path: "/api/runtime/agents", body: { action: "available", cwd: "/project" } }]);
  const facts = screen.getByLabelText("主体与运行").textContent;
  expect(facts).toContain("agent-a");
  expect(facts).toContain("flow-a");
  expect(facts).toContain("goal-a");
  expect(facts).toContain("职责 · review · v2");
  expect(facts).toContain("订阅 · file-watch");
  expect(facts).toContain("资源 · project-data · v3 · 待核验");
  expect(facts).toContain("L3 · 读取、模型调用、处理、保存");
  expect(facts).toContain("memory-1 · v3 · 来源 source-task");
  expect(facts).not.toMatch(/其他主体|无权查看的团队/);
});

async function openMemory() {
  const value = research();
  value.projectKey = value.cwd;
  value.runtime!.agentId = "local";
  value.runtime!.business = "research";
  const calls: Record<string, unknown>[] = [];
  const note = { subject: "旧基线", id: "record-1", source: value.id, version: 3, status: "verified",
    scope: "project", content: "不自动展开的正文", evidence: { jobId: "work-4" } };
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    calls.push({ path, body });
    if (body.action === "archive") return Response.json({ item: { ...note, version: 4, status: "retired" } });
    return Response.json({ items: [note, { ...note, id: "record-2", scope: "team", subject: "未授权的团队主题" }] });
  });
  const { user } = await details({ ...value, serviceGeneration: 4 });
  await user.click(screen.getByRole("button", { name: "Agent 与授权" }));
  expect(calls).toHaveLength(0);
  await user.type(screen.getByLabelText("查阅任务可见记忆"), "基线");
  await user.click(screen.getByRole("button", { name: "查询记忆" }));
  return { user, calls };
}

test("显式检索只查当前任务可见记忆，保留证据索引，不自动展开正文或团队材料", async () => {
  const { calls } = await openMemory();
  expect(await screen.findByText(/旧基线/)).toBeTruthy();
  const facts = screen.getByLabelText("可见记忆").textContent;
  expect(facts).toContain("已验证 · 项目 · v3");
  expect(facts).toContain("来源 task-a · 作业 work-4");
  expect(facts).not.toMatch(/未授权的团队主题|不自动展开的正文/);
  expect(calls).toEqual([{ path: "/api/runtime/memory", body: {
    action: "search", purpose: "review", taskId: "task-a", query: "基线",
  } }]);
});

test("单项归档核对检索到的记忆版本，确认后再提交并展示新版本", { timeout: 12000 }, async () => {
  const { calls, user } = await openMemory();
  await user.click(await screen.findByRole("button", { name: "归档旧基线" }));
  expect(await screen.findByText("归档后停止检索该项，并撤销依赖它的授权。")).toBeTruthy();
  expect(calls).toHaveLength(1);
  await user.click(screen.getByRole("button", { name: "确认归档" }));
  expect(await screen.findByText("旧基线已归档 · v4")).toBeTruthy();
  expect(calls[1]).toEqual({ path: "/api/runtime/memory", body: {
    action: "archive", taskId: "task-a", id: "record-1", expectedVersion: 3,
  } });
});

test("撤销任务信任只针对当前任务与主体，按原授权号和版本提交，实际停止仍需另查", async () => {
  const value = research();
  value.runtime!.agentId = "local";
  value.autonomy!.authority = { level: "L3", uses: ["read", "process", "model", "persist"],
    trust: { id: "grant-1", subject: "local", taskId: "task-a", maxUses: 4, used: 1,
      expiresAt: "2098-04-02T08:40:00Z", scope: { risk: "R1", digest: "request-8" } } };
  const writes: unknown[] = [];
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    writes.push({ path, body: JSON.parse(String(init.body)) });
    return Response.json({ revokedAt: stamp, version: 9 });
  });
  const { user } = await details({ ...value, serviceGeneration: 4 });
  await user.click(screen.getByRole("button", { name: "Agent 与授权" }));
  expect(screen.getByText(/本任务信任 · R1 · 已用 1 \/ 4/)).toBeTruthy();
  expect(writes).toHaveLength(0);
  await user.click(screen.getByRole("button", { name: "撤销任务信任" }));
  expect(await screen.findByText("信任已撤销，请核对在途作业。")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "撤销任务信任" })).toBeNull();
  expect(writes).toEqual([{ path: "/api/runtime/authority", body: {
    action: "revoke", taskId: "task-a", expectedVersion: 8, trustId: "grant-1",
  } }]);
});

test("按主体紧停须二次确认影响范围，切换时先查询且不沿用任务级版本", { timeout: 12000 }, async () => {
  const writes: unknown[] = [];
  vi.stubGlobal("fetch", async (_path: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    writes.push(body);
    if (body.action === "inspect") return Response.json({ inFlight: [] });
    return Response.json({ control: { ...body, id: "ctrl", status: "requesting" }, inFlight: [] });
  });
  const { user } = await details({ ...research(), serviceGeneration: 4 });
  await user.click(screen.getByRole("button", { name: "运行控制" }));
  await user.click(await screen.findByRole("radio", { name: "当前主体" }));
  await user.click(await screen.findByRole("button", { name: "紧急停止" }));
  expect(await screen.findByText("将紧停当前主体 agent-a 的全部任务，请核对影响范围。")).toBeTruthy();
  expect(writes).toEqual([{ action: "inspect", scope: "task", taskId: "task-a" },
    { action: "inspect", scope: "agent", agentId: "agent-a" }]);
  await user.click(screen.getByRole("button", { name: "确认紧停" }));
  expect(await screen.findByText("已请求停止，等待回执")).toBeTruthy();
  expect(writes[2]).toEqual({ action: "emergency", scope: "agent", agentId: "agent-a" });
});

test("全局停用始终先确认影响和原控制编号，禁止向服务发送任务范围字段", { timeout: 12000 }, async () => {
  const requests: unknown[] = [];
  vi.stubGlobal("fetch", async (_path: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    requests.push(body);
    if (body.action === "inspect") return Response.json({ inFlight: [] });
    const status = body.action === "disable" ? "stopped" : "released";
    return Response.json({ control: { id: "hold-all", scope: "global", action: "disable", status, summary: "本机已停用" }, inFlight: [] });
  });
  const { user } = await details({ ...research(), serviceGeneration: 4 });
  await user.click(screen.getByRole("button", { name: "运行控制" }));
  await user.click(await screen.findByRole("radio", { name: "本机全局" }));
  await user.click(await screen.findByRole("button", { name: "停用" }));
  expect(await screen.findByText("将停用本机全部任务，并阻止新任务启动。")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "确认停用" }));
  await user.click(await screen.findByRole("button", { name: "解除停用" }));
  await user.click(await screen.findByRole("button", { name: "确认解除" }));
  expect(await screen.findByText("控制已解除")).toBeTruthy();
  expect(requests.slice(1)).toEqual([
    { action: "inspect", scope: "global" },
    { action: "disable", scope: "global" },
    { action: "resume", scope: "global", controlId: "hold-all" },
  ]);
});

test("按活动暂停保留所属任务和检查点，结果未知时须核对风险再解除", { timeout: 12000 }, async () => {
  const requests: unknown[] = [];
  const value = research();
  value.autonomy!.jobActivities = [{ kind: "tool", activityId: "tool-2", attemptId: "try-a", jobId: "job-b",
    attempt: 1, status: "running", startedAt: stamp }];
  vi.stubGlobal("fetch", async (_path: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    requests.push(body);
    if (body.action === "inspect") return Response.json({ inFlight: [] });
    const status = body.action === "pause" ? "unknown" : "released";
    return Response.json({ control: { ...body, id: "pause-2", action: "pause", status }, inFlight: [] });
  });
  const { user } = await details({ ...value, serviceGeneration: 4 });
  await user.click(screen.getByRole("button", { name: "运行控制" }));
  await user.click(await screen.findByRole("radio", { name: "活动 tool-2" }));
  await user.click(await screen.findByRole("button", { name: "暂停活动" }));
  expect(await screen.findByText("仍有外部影响待核对")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "解除暂停" }));
  expect(await screen.findByText("外部结果仍未知，解除控制后仍需核对原操作。")).toBeTruthy();
  expect(requests).toHaveLength(3);
  await user.click(screen.getByRole("button", { name: "确认解除" }));
  const target = { scope: "activity", taskId: "task-a", activityId: "tool-2" };
  expect(requests.slice(1)).toEqual([
    { ...target, action: "inspect" }, { ...target, action: "pause", expectedVersion: 8 },
    { ...target, action: "resume", expectedVersion: 8, controlId: "pause-2" },
  ]);
});
