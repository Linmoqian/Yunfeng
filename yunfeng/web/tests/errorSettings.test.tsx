/* 错误定位到可操作的设置页；凭据更新保留无关供应商配置。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { useState } from "react";
import { TaskAttention } from "../src/features/workbench/components/TaskAttention";
import { WorkspaceSettings } from "../src/features/workbench/components/WorkspaceSettings";
import { ProviderSettingsService } from "../src/features/workbench/services/providerSettings";
import { NetworkSettings } from "../src/features/workbench/components/NetworkSettings";
import { settingsForError, type SettingsTarget } from "../src/features/workbench/settingsNavigation";
import type { TaskState } from "../src/services/taskService";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
Object.defineProperty(window, "matchMedia", { value: () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }) });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

test("凭据错误定位模型页并保留供应商上下文，网络错误不误导为凭据错误", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ providers: [
    { id: "openai", name: "OpenAI", configured: false, modelCount: 1, methods: [{ type: "api_key", label: "API Key" }] },
  ] })));
  function Page() {
    const [target, setTarget] = useState<SettingsTarget>();
    return <><TaskAttention task={{ status: "failed", attentionReason: "No API key found", model: { provider: "openai", modelId: "example" } } as TaskState}
      busy={false} canResend={false} onResend={async () => {}} onEdit={() => {}} onOpenSettings={setTarget} />
      <WorkspaceSettings open={Boolean(target)} target={target} onClose={() => setTarget(undefined)} themeMode="light" onThemeChange={() => {}}
        modelSelection={null} modelOptions={[]} modelLoading={false} modelError={null} onModelChange={() => {}} onRetryModels={() => {}} connectionState="connected" /></>;
  }
  render(<Page />);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "查看处理方式" }));
  await user.click(await screen.findByRole("button", { name: "配置模型供应商" }));
  expect(await screen.findByRole("tabpanel", { name: "模型" })).toBeTruthy();
  expect(await screen.findByRole("button", { name: "配置 API Key" })).toBeTruthy();
  expect(screen.getByText("OpenAI")).toBeTruthy();
  expect(settingsForError("connect ETIMEDOUT", "openai")).toEqual({ section: "network", provider: "openai" });
  expect(settingsForError("ENOENT: session file missing")).toBeNull();
});

test("供应商保存保留其他字段及空白凭据，读取失败不写入", async () => {
  const config = { providers: { openai: { apiKey: "test-existing", models: [{ id: "example" }] }, other: { apiKey: "test-other" } }, extra: true };
  const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, options) => options?.method === "PUT"
    ? new Response('{"success":true}') : new Response(JSON.stringify(config)));
  const service = new ProviderSettingsService();
  await service.saveEndpoint("openai", "https://example.com/v1");
  const body = JSON.parse(String(fetchMock.mock.calls.find(([, options]) => options?.method === "PUT")?.[1]?.body));
  expect(body).toEqual({ ...config, providers: { ...config.providers, openai: { ...config.providers.openai, baseUrl: "https://example.com/v1" } } });
  fetchMock.mockClear(); fetchMock.mockResolvedValue(new Response("error", { status: 500 }));
  await expect(service.saveEndpoint("openai", "https://example.com/v1")).rejects.toThrow();
  expect(fetchMock.mock.calls.some(([, options]) => options?.method === "PUT")).toBe(false);
});

test("网络设置实际检查任务服务，连接失败不报告已恢复", async () => {
  const fetchMock = vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("Failed to fetch"))
    .mockResolvedValueOnce(new Response('{"tasks":[]}'));
  const reconnect = vi.fn(), provider = vi.fn();
  render(<NetworkSettings state="offline" onReconnect={reconnect} onProvider={provider} />);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "检查连接并重新同步" }));
  expect(await screen.findByText("Failed to fetch")).toBeTruthy();
  expect(reconnect).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "检查连接并重新同步" }));
  await waitFor(() => expect(reconnect).toHaveBeenCalledOnce());
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await user.click(screen.getByRole("button", { name: "配置供应商服务地址" }));
  expect(provider).toHaveBeenCalledOnce();
});

test("设置搜索无匹配时提供清除入口，回车打开匹配分类", async () => {
  render(<WorkspaceSettings open onClose={vi.fn()} themeMode="light" onThemeChange={vi.fn()}
    modelSelection={null} modelOptions={[]} modelLoading={false} modelError={null} onModelChange={vi.fn()}
    onRetryModels={vi.fn()} connectionState="connected" />);
  const input = screen.getByLabelText("搜索设置");
  await userEvent.type(input, "不存在的页面");
  expect(screen.getByText("没有匹配的设置")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "清除搜索" }));
  expect(document.activeElement).toBe(input);
  await userEvent.type(input, "存储{Enter}");
  expect(screen.getByRole("tabpanel", { name: "数据与存储" })).toBeTruthy();
});
