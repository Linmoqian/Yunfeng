/* SDK 认证表单交互回归：密钥步骤、订阅登录与关闭时回收。
 * Created on 2026-10-28
 * @author: https://github.com/Linmoqian
 */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { ProviderLogin } from "../src/features/workbench/components/ProviderLogin";
import { ProviderAuthService, type AuthView, type ProviderEntry } from "../src/features/workbench/services/providerAuth";
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
Object.defineProperty(window, "matchMedia", { value: () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }) });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const provider: ProviderEntry = { id: "example", name: "Example", configured: false, modelCount: 2,
  methods: [{ type: "api_key", label: "API Key" }, { type: "oauth", label: "订阅账号登录" }] };
const view: AuthView = { id: "job", provider: "example", status: "pending", events: [], prompt: { id: "step", type: "secret", message: "API Key" } };

test("SDK 密钥提示提交至当前步骤，完成后刷新且不回显凭据", async () => {
  const start = vi.spyOn(ProviderAuthService.prototype, "start").mockResolvedValue(view);
  const answer = vi.spyOn(ProviderAuthService.prototype, "answer").mockResolvedValue({ ...view, status: "complete", prompt: undefined });
  const saved = vi.fn();
  render(<ProviderLogin provider={provider} onSaved={saved} />);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "配置 API Key" }));
  const input = await screen.findByLabelText("API Key");
  expect(input.getAttribute("type")).toBe("password");
  await user.type(input, "test-only-value");
  await user.click(screen.getByRole("button", { name: "继续" }));
  expect(start).toHaveBeenCalledWith("example", "api_key");
  expect(answer).toHaveBeenCalledWith("job", "step", "test-only-value");
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(screen.queryByLabelText("API Key")).toBeNull();
  expect(screen.queryByText("test-only-value")).toBeNull();
});

test("OAuth 设备码和手动回调沿用 SDK 提示，离开设置取消会话", async () => {
  const start = vi.spyOn(ProviderAuthService.prototype, "start").mockResolvedValue({ ...view,
    events: [{ type: "device_code", userCode: "TEST-CODE", verificationUri: "https://example.com/auth" }],
    prompt: { id: "callback", type: "manual_code", message: "粘贴回调地址" } });
  const cancel = vi.spyOn(ProviderAuthService.prototype, "cancel").mockResolvedValue({ ...view, status: "cancelled", prompt: undefined });
  const page = render(<ProviderLogin provider={provider} onSaved={() => {}} />);
  await userEvent.setup().click(screen.getByRole("button", { name: "订阅账号登录" }));
  expect(await screen.findByText("TEST-CODE")).toBeTruthy();
  expect(screen.getByRole("link", { name: "打开授权页面" }).getAttribute("href")).toBe("https://example.com/auth");
  expect(screen.getByLabelText("粘贴回调地址")).toBeTruthy();
  expect(start).toHaveBeenCalledWith("example", "oauth");
  page.unmount();
  expect(cancel).toHaveBeenCalledWith("job");
});

test("开始请求晚于组件卸载返回时仍取消，避免遗留后台登录", async () => {
  let finish!: (value: AuthView) => void;
  vi.spyOn(ProviderAuthService.prototype, "start").mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  const cancel = vi.spyOn(ProviderAuthService.prototype, "cancel").mockResolvedValue({ ...view, status: "cancelled" });
  const saved = vi.fn(), page = render(<ProviderLogin provider={provider} onSaved={saved} />);
  await userEvent.setup().click(screen.getByRole("button", { name: "配置 API Key" }));
  page.unmount(); finish(view);
  await waitFor(() => expect(cancel).toHaveBeenCalledWith("job"));
  expect(saved).not.toHaveBeenCalled();
});
