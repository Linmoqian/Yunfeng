/* 会话输入的发送、排队、失败保留和键盘规则。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Composer } from "../src/features/workbench/components/Composer";

// jsdom 不测布局；真实尺寸与自动增高由原生窗口验收。
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
afterEach(cleanup);
const props = { isDraft: false, running: true, isLegacy: false, sending: false, streamStatus: "streaming" as const, stopping: false };

test("科研运行时仅补充目标，不提供重复停止或两种调度选项", async () => {
  const onSubmit = vi.fn(async () => {}), onStop = vi.fn(async () => {});
  render(<Composer {...props} research onSubmit={onSubmit} onStop={onStop} />);
  expect(screen.queryByRole("button", { name: "停止生成" })).toBeNull();
  await userEvent.type(screen.getByRole("textbox"), "比较更低耗时的参数");
  expect(screen.queryByRole("button", { name: "消息处理方式" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "发送消息" }));
  expect(onSubmit).toHaveBeenCalledExactlyOnceWith("比较更低耗时的参数");
  expect(onStop).not.toHaveBeenCalled();
});

test("开发会话运行时可停止生成，输入消息直接排队", async () => {
  const onStop = vi.fn(async () => {});
  const onSubmit = vi.fn(async () => {});
  render(<Composer {...props} onSubmit={onSubmit} onStop={onStop} />);
  const input = screen.getByRole<HTMLTextAreaElement>("textbox");
  await userEvent.type(input, "补充需求");
  await userEvent.click(screen.getByRole("button", { name: "停止生成" }));
  expect(onStop).toHaveBeenCalledOnce();
  expect(input.value).toBe("补充需求");
  expect(onSubmit).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "排队到下一轮" }));
  expect(onSubmit).toHaveBeenCalledExactlyOnceWith("补充需求");
});

test("提交失败后保持完整原稿，重试被接受后才清空", async () => {
  const onSubmit = vi.fn<(text: string) => Promise<void>>()
    .mockRejectedValueOnce(new Error("连接中断"))
    .mockResolvedValueOnce();
  render(<Composer {...props} running={false} streamStatus="idle" onSubmit={onSubmit} onStop={vi.fn()} />);
  const input = screen.getByRole<HTMLTextAreaElement>("textbox");
  const original = "  首行\n  次行  ";
  fireEvent.change(input, { target: { value: original } });
  const submit = screen.getByRole("button", { name: "发送消息" });
  await userEvent.click(submit);
  expect((await screen.findByRole("alert")).textContent).toBe("连接中断");
  expect(input.value).toBe(original);
  await userEvent.click(submit);
  expect(onSubmit.mock.calls).toEqual([["首行\n  次行"], ["首行\n  次行"]]);
  expect(input.value).toBe("");
});

test("中文输入候选确认不提交，Shift+Enter 换行，Enter 提交", async () => {
  const onSubmit = vi.fn(async () => {});
  render(<Composer {...props} running={false} streamStatus="idle" onSubmit={onSubmit} onStop={vi.fn()} />);
  const input = screen.getByRole<HTMLTextAreaElement>("textbox");
  await userEvent.type(input, "首行");
  fireEvent.keyDown(input, { key: "Enter", isComposing: true });
  fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
  expect(onSubmit).not.toHaveBeenCalled();
  await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
  await userEvent.type(input, "次行");
  expect(input.value).toBe("首行\n次行");
  await userEvent.keyboard("{Enter}");
  expect(onSubmit).toHaveBeenCalledExactlyOnceWith("首行\n次行");
});

test("新会话选择建议后聚焦输入框，保留编辑权且不会自动发送", async () => {
  const onSubmit = vi.fn();
  render(<Composer {...props} isDraft running={false} streamStatus="idle" onSubmit={onSubmit} onStop={vi.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: "了解项目" }));
  const input = screen.getByRole("textbox") as HTMLTextAreaElement;
  expect(input.value).toContain("项目");
  expect(document.activeElement).toBe(input);
  expect(onSubmit).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "了解项目" })).toBeNull();
});

test("斜杠菜单键盘选取后只填草稿，Esc 保留原文", async () => {
  const onSubmit = vi.fn();
  render(<Composer {...props} isDraft running={false} streamStatus="idle" onSubmit={onSubmit} onStop={vi.fn()} />);
  const input = screen.getByRole("textbox") as HTMLTextAreaElement;
  await userEvent.type(input, "/");
  expect(screen.getByRole("button", { name: "发送消息" }).hasAttribute("disabled")).toBe(true);
  await userEvent.keyboard("{ArrowDown}{Enter}");
  expect(input.value).toContain("未提交");
  expect(onSubmit).not.toHaveBeenCalled();
  await userEvent.clear(input);
  await userEvent.type(input, "/{Escape}");
  expect(input.value).toBe("/");
  expect(screen.queryByRole("listbox")).toBeNull();
});
