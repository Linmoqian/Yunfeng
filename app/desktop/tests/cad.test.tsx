/* 验证任务右栏入口、对话发送和脚本应用边界。
 * Created on 2026-12-16
 * @author: https://github.com/Linmoqian
 */
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TaskSurface } from "../src/features/workbench/embedded/TaskSurface";

afterEach(() => {
  cleanup();
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

it("仅手动载入助手脚本，跨任务不带出草稿", async () => {
  const post = vi.fn();
  vi.stubGlobal("Worker", class { postMessage = post; terminate() {} });
  history.replaceState(null, "", "/?task=a");
  const send = vi.fn();
  const surface = (id: string) => <TaskSurface taskId={id} research={false} onGoal={send}
    conversation={[{role:"assistant", text:"```sculta\npin = cyl(2,8)\n```"},
      {role:"user", text:"```sculta\nbad\n```"}]}>对话</TaskSurface>;
  const ui = render(surface("a"));
  fireEvent.click(screen.getByText("AI CAD 工作台"));
  const goal = await screen.findByLabelText("建模需求");
  expect(location.search).toContain("view=cad");
  fireEvent.change(goal, {target:{value:"加厚底板"}});
  fireEvent.click(screen.getByText("发送给 AI"));
  expect(send).toHaveBeenCalledWith(expect.stringMatching(/加厚底板[\s\S]*plate = box/));
  fireEvent.click(screen.getByText("载入回复"));
  expect(screen.getByDisplayValue("pin = cyl(2,8)")).toBeTruthy();
  expect(post).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText("预览"));
  expect(post).toHaveBeenLastCalledWith("pin = cyl(2,8)");
  ui.rerender(surface("b"));
  expect(screen.queryByLabelText("建模需求")).toBeNull();
});
