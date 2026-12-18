/* 团队交互核心回归：折叠草稿、输入法发送边界与告示牌失败恢复。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { afterAll, afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "antd";
import type { TeamWorkspace } from "../src/features/workbench/hooks/useTeamWorkspace";
import { TeamWorkbench } from "../src/features/workbench/components/TeamWorkbench";
import { TeamChat } from "../src/features/workbench/components/TeamChat";
import { TeamContacts } from "../src/features/workbench/components/TeamContacts";
import { TeamNoticeBoard } from "../src/features/workbench/components/TeamNoticeBoard";
import { MemberEditor } from "../src/features/workbench/components/MemberEditor";
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.stubGlobal("matchMedia", () => ({ matches: true, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
afterAll(() => vi.unstubAllGlobals());
afterEach(cleanup);
function workspace(extra = {}): TeamWorkspace {
  return { available: true, busy: false, notice: "", team: { id: "local", name: "研究组", owner: "工程师", members: ["工程师"] }, snapshot: null, messages: [], board: "本周核对实验结果", links: [{ title: "资料", url: "https://example.com" }], send: vi.fn().mockResolvedValue(true), saveBoard: vi.fn().mockResolvedValue(true), create: vi.fn(), ...extra } as unknown as TeamWorkspace;
}

test("通讯录展开支持键盘，收起后保留创建草稿，不误触提交", async () => {
  const state = workspace({ team: null });
  render(<App><TeamContacts state={state} /></App>);
  await userEvent.type(screen.getByLabelText("团队名称"), "实验室");
  await userEvent.type(screen.getByLabelText("你的名称"), "工程师");
  const toggle = screen.getByRole("button", { name: "新建团队", exact: true });
  await userEvent.click(toggle);
  await waitFor(() => expect(screen.queryByLabelText("团队名称")).toBeNull());
  toggle.focus(); await userEvent.keyboard("{Enter}");
  expect((screen.getByLabelText("团队名称") as HTMLInputElement).value).toBe("实验室");
  expect(state.create).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "创建团队" }));
  expect(state.create).toHaveBeenCalledWith("实验室", "工程师");
});

test("团队消息遵守输入法与换行边界，失败保留草稿和幂等标识，确认后清空", async () => {
  const state = workspace({ send: vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true) });
  render(<TeamChat state={state} onBack={vi.fn()} />);
  const input = screen.getByLabelText("团队消息", { selector: "textarea" }) as HTMLTextAreaElement;
  fireEvent.change(input, { target: { value: "核对实验" } });
  fireEvent.keyDown(input, { key: "Enter", isComposing: true });
  fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
  expect(state.send).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => expect(state.send).toHaveBeenCalledTimes(1));
  expect(input.value).toBe("核对实验");
  const id = vi.mocked(state.send).mock.calls[0][0];
  await userEvent.click(screen.getByRole("button", { name: "发送团队消息" }));
  await waitFor(() => expect(input.value).toBe(""));
  expect(state.send).toHaveBeenLastCalledWith(id, "核对实验");
});

test("告示牌失败保留草稿与链接，成功读取权威快照，取消归还焦点，未建团队禁用编辑", async () => {
  const state = workspace({ saveBoard: vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true) });
  const view = render(<TeamNoticeBoard state={state} />);
  await userEvent.click(screen.getByRole("button", { name: "编辑团队公告" }));
  const editor = await screen.findByLabelText("团队公告");
  await userEvent.clear(editor); await userEvent.type(editor, "周五复核实验，保留原始记录");
  await userEvent.click(screen.getByRole("button", { name: "保存" }));
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect((editor as HTMLTextAreaElement).value).toContain("周五复核");
  await userEvent.click(screen.getByRole("button", { name: "保存" }));
  expect(state.saveBoard).toHaveBeenLastCalledWith("周五复核实验，保留原始记录", state.links);
  view.rerender(<TeamNoticeBoard state={{ ...state, board: "周五复核实验，保留原始记录" }} />);
  await waitFor(() => expect(screen.queryByLabelText("团队公告")).toBeNull());
  expect(screen.getByText("周五复核实验，保留原始记录")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "编辑团队公告" }));
  const next = await screen.findByLabelText("团队公告");
  fireEvent.keyDown(next, { key: "Escape" });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "编辑团队公告" })));
  view.rerender(<TeamNoticeBoard state={{ ...state, team: null }} />);
  expect((screen.getByRole("button", { name: "编辑团队公告" }) as HTMLButtonElement).disabled).toBe(true);
});

test("告示牌只提交一次，保存中冻结编辑，成功后明确反馈，未修改不提交", async () => {
  let confirm!: (value: boolean) => void;
  const pending = new Promise<boolean>((resolve) => { confirm = resolve; });
  const state = workspace({ saveBoard: vi.fn().mockReturnValue(pending) });
  const view = render(<TeamNoticeBoard state={state} />);
  await userEvent.click(screen.getByRole("button", { name: "编辑团队公告" }));
  const editor = await screen.findByLabelText("团队公告");
  expect((screen.getByRole("button", { name: "保存" }) as HTMLButtonElement).disabled).toBe(true);
  await userEvent.clear(editor); await userEvent.type(editor, "新的团队约定");
  expect(screen.getByRole("status").textContent).toContain("未保存");
  fireEvent.keyDown(editor, { key: "Enter", metaKey: true });
  fireEvent.keyDown(editor, { key: "Enter", metaKey: true });
  expect(state.saveBoard).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("status").textContent).toContain("保存中");
  expect((editor as HTMLTextAreaElement).disabled).toBe(true);
  confirm(true);
  view.rerender(<TeamNoticeBoard state={{ ...state, board: "新的团队约定" }} />);
  await waitFor(() => expect(screen.getByRole("status").textContent).toContain("已保存"));
  expect(screen.getByText("新的团队约定")).toBeTruthy();
});

test("添加成员先填写基本资料，收起更多设置后可直接添加", async () => {
  const user = userEvent.setup();
  const save = vi.fn().mockResolvedValue(true);
  const close = vi.fn();
  render(<MemberEditor member={null} save={save} close={close} />);

  const name = screen.getByRole("textbox", { name: "成员名称" });
  const identity = screen.getByRole("combobox", { name: "成员身份" });
  const add = screen.getByRole<HTMLButtonElement>("button", { name: "添加成员" });
  const more = screen.getByRole("button", { name: "更多设置" });
  expect(add.disabled).toBe(true);
  expect(screen.getAllByRole("textbox")).toEqual([name]);
  expect(screen.getAllByRole("combobox")).toEqual([identity]);

  await user.type(name, "实验机械臂");
  await user.click(identity);
  await user.click(screen.getByText("实体机器人", { exact: true }));
  await user.click(screen.getByRole("combobox", { name: "机器人类型" }));
  await user.click(screen.getByText("机械臂", { exact: true }));
  expect(screen.queryByRole("textbox", { name: "机器人型号" })).toBeNull();
  expect(screen.queryByRole("combobox", { name: "成员权限" })).toBeNull();

  await user.click(more);
  expect(screen.getByRole("combobox", { name: "成员权限" })).toBeTruthy();
  await user.type(screen.getByRole("textbox", { name: "机器人型号" }), "lab-arm");
  await user.click(more);
  await waitFor(() => expect(screen.queryByRole("textbox", { name: "机器人型号" })).toBeNull());
  await user.click(more);
  const model = screen.getByRole<HTMLInputElement>("textbox", { name: "机器人型号" });
  expect(model.value).toBe("lab-arm");
  await user.clear(model);
  await user.click(more);
  await user.click(add);

  expect(save).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
    name: "实验机械臂",
    access: "observer",
    robotControl: false,
    robot: expect.objectContaining({ kind: "arm", model: "" }),
  }));
  expect(close).toHaveBeenCalledOnce();
});

test("成员切换为实体机器人时清除助手字段，保存失败保留设备草稿", async () => {
  const save = vi.fn().mockResolvedValue(false);
  const member = { id: "actor", nodeId: "node", profile: { name: "助手", kind: "agent" as const, access: "observer" as const, summary: "", enabled: true, robotControl: false, assistant: { model: "model", provider: "local", skills: ["记录"] }, robot: null } };
  render(<MemberEditor member={member} save={save} close={vi.fn()} />);
  expect(screen.getByRole<HTMLInputElement>("textbox", { name: "助手模型" }).value).toBe("model");
  await userEvent.click(screen.getByRole("combobox", { name: "成员身份" }));
  await userEvent.click(screen.getByText("实体机器人", { exact: true }));
  expect(screen.queryByLabelText("助手模型")).toBeNull();
  expect(screen.getByRole("switch", { name: "允许设备控制" }).getAttribute("aria-checked")).toBe("false");
  await userEvent.type(screen.getByLabelText("机器人型号"), "vehicle-test");
  await userEvent.click(screen.getByRole("button", { name: "保存成员" }));
  await screen.findByRole("alert");
  expect(save).toHaveBeenCalledWith("actor", expect.objectContaining({ kind: "robot", assistant: null, robotControl: false, robot: expect.objectContaining({ kind: "vehicle", model: "vehicle-test" }) }));
  expect((screen.getByLabelText("机器人型号") as HTMLInputElement).value).toBe("vehicle-test");
});

test("浏览器团队入口可用键盘浏览成员分工，不展示无法提交的创建表单", async () => {
  const state = workspace({ available: false, team: null });
  render(<App><TeamContacts state={state} /><TeamChat state={state} onBack={vi.fn()} /></App>);
  expect(screen.queryByLabelText("团队名称")).toBeNull();
  const program = screen.getByRole("button", { name: "程序" });
  program.focus();
  await userEvent.keyboard("{Enter}");
  expect(program.getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByText(/执行约定的脚本/)).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "接受邀请" }));
  expect(screen.getByText(/粘贴邀请/)).toBeTruthy();
});

test("协作链接错误在弹窗内提示，修正后保留标题并保存", async () => {
  const state = workspace({ files: [] });
  render(<App><TeamWorkbench state={state} /></App>);
  await userEvent.click(screen.getByRole("button", { name: "添加协作链接" }));
  await userEvent.type(screen.getByLabelText("链接标题"), "实验结果");
  const field = screen.getByLabelText("链接地址");
  await userEvent.type(field, "https://");
  await userEvent.click(screen.getByRole("button", { name: "保存链接" }));
  expect((await screen.findByRole("alert")).textContent).toContain("请输入完整的 HTTP 或 HTTPS 地址");
  expect(state.saveBoard).not.toHaveBeenCalled();
  await userEvent.type(field, "example.org/results");
  await userEvent.click(screen.getByRole("button", { name: "保存链接" }));
  expect(state.saveBoard).toHaveBeenCalledWith(state.board, [...state.links, { title: "实验结果", url: "https://example.org/results" }]);
});
