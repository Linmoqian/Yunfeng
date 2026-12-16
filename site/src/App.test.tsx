/* 云枫官网跨设备交互演示
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
afterEach(cleanup);
it("拒绝后重播，再批准开发任务", async () => {
  const u = userEvent.setup();
  render(<App />);
  await u.click(screen.getByText("拒绝"));
  expect(screen.getAllByText(/已拒绝/).length).toBeGreaterThan(0);
  await u.click(screen.getByText("重播"));
  await u.click(screen.getByText("同意"));
  expect(screen.queryByText("同意")).toBeNull();
  expect(await screen.findAllByText("12 项测试全部通过", {}, { timeout: 3000 })).toHaveLength(2);
});
it("切换模式取消旧任务", async () => {
  const u = userEvent.setup();
  render(<App />);
  await u.click(screen.getByText("同意"));
  await u.click(screen.getByRole("button", { name: "科研" }));
  await u.click(screen.getByText("同意"));
  expect(await screen.findAllByText("缩小 14.4%，解压字节一致", {}, { timeout: 3000 })).toHaveLength(2);
  expect(screen.queryByText("12 项测试全部通过")).toBeNull();
});
