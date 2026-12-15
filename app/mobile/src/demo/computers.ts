/* 两台演示电脑的内存任务、审批、消息及工作区数据
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import type { WorkspaceClient, NewTaskOptions, TaskQuery } from "@/lib/gateway";
import type { SessionMessage, TaskState, TaskStreamEvent, TaskCommand, TaskIntervention } from "@/lib/types";

type Listener = (event: TaskStreamEvent) => void;
export type DemoId = "office" | "studio";
export const names = { office: "办公电脑", studio: "设计工作站" };
type Sample = [string, string, TaskState["status"], string, string];
const samples: Record<DemoId, Sample[]> = {
  office: [
    ["云枫", "调整移动端布局", "waiting_approval", "手机端会保留当前对话。你可以随时拉开左侧菜单查看其他项目，回到原会话时继续输入。\n\n**这次调整的三个位置**\n\n1. **设备**　从侧栏顶部切换电脑，或配对新设备。\n2. **项目**　点文件夹展开会话，点右侧的编辑图标在项目内新建。\n3. **对话**　点右上角浏览文件，输入框左侧可以切换模型和打开终端。\n\n平板横屏时，项目和对话可以并排显示。", "开发助手"],
    ["云枫", "检查任务事件流", "running", "正在核对重连后的消息顺序。", "测试助手"],
    ["云枫", "补充接入说明", "completed", "已整理连接引导和常见问题。", "开发助手"],
    ["实验记录", "汇总本周测量结果", "waiting_input", "需要按日期还是批次汇总？", "林舟"],
    ["实验记录", "导出图表", "failed", "示例数据中缺少日期列，可以重试。", "测试助手"],
    ["个人笔记", "整理会议纪要", "completed", "整理了三条待办事项。", "林舟"],
  ],
  studio: [
    ["图标库", "确认枫叶图标方案", "waiting_approval", "图标已完成，请确认示例预览。", "设计助手"],
    ["图标库", "整理图标目录", "completed", "已将常用图标分为三组。", "设计助手"],
    ["作品集", "制作封面", "running", "正在组合版式。", "排版助手"],
    ["作品集", "调整暗色主题", "waiting_input", "你更喜欢哪种灰色？", "陈禾"],
  ],
};

export class DemoComputer implements WorkspaceClient {
  private tasks = new Map<string, TaskState>();
  private history = new Map<string, SessionMessage[]>();
  private summaries = new Set<Listener>();
  private events = new Map<string, Listener>();
  readonly initialOwners = new Map<string, string>();
  readonly folder: string;
  readonly name: string;
  readonly terminals: string[][] = [[], []];

  constructor(readonly id: DemoId) {
    this.name = names[id];
    this.folder = "/Projects/" + samples[id][0][0];
    samples[id].forEach(([folder, title, status, reply, owner], i) => {
      const task = this.add(title, status, { cwd: "/Projects/" + folder }, i + 1);
      this.initialOwners.set(task.id, owner);
      this.append(task.id, "assistant", reply);
    });
  }

  private add(title: string, status: TaskState["status"], options: NewTaskOptions, hours = 0) {
    const id = this.id + "-" + this.tasks.size;
    const date = new Date(Date.now() - hours * 3600000).toISOString();
    const task: TaskState = { schemaVersion: 1, id, sessionId: id, cwd: options.cwd || this.folder,
      title: title.slice(0, 60), model: options.model ?? { provider: "demo", modelId: "standard" },
      source: "task", status, phase: "unknown", currentAction: "", activeToolNames: [],
      pendingApprovalIds: status === "waiting_approval" ? [id] : [],
      createdAt: date, updatedAt: date, lastEventSeq: 0 };
    this.tasks.set(id, task);
    this.history.set(id, []);
    this.append(id, "user", title);
    return task;
  }

  private append(id: string, role: string, content: string) {
    const log = this.history.get(id)!;
    log.push({ role, content, id: id + "-" + log.length });
  }

  private update(id: string, patch: Partial<TaskState>) {
    const task = { ...this.tasks.get(id)!, ...patch, updatedAt: new Date().toISOString() };
    this.tasks.set(id, task);
    const event = { type: "task_updated", taskId: id, data: task };
    this.summaries.forEach(fn => fn(event));
    this.events.get(id)?.(event);
    return task;
  }

  private reply(id: string, text: string) {
    this.append(id, "assistant", text);
    this.events.get(id)?.({ type: "message_delta", data: { delta: text } });
    this.events.get(id)?.({ type: "message_completed", id: String(this.history.get(id)?.length) });
  }

  async loadTasks({ q = "", cursor, limit = 100 }: TaskQuery = {}) {
    const rows = [...this.tasks.values()].filter(t => t.status !== "archived" &&
      [t.title, t.cwd, t.currentAction].some(s => s.toLowerCase().includes(q.toLowerCase())))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const start = Number(cursor ?? 0);
    return { tasks: rows.slice(start, start + limit), total: rows.length,
      nextCursor: rows.length > start + limit ? String(start + limit) : undefined };
  }

  async createTask(message = "", options: NewTaskOptions = {}) {
    const task = this.add(message, "completed", options);
    this.append(task.id, "assistant", "已收到你的任务。这是模拟回复，未调用真实模型。");
    return { task, sessionId: task.id };
  }

  async loadTaskConversation(id: string) { return [...this.history.get(id) ?? []]; }
  async renameTask(id: string, title: string) { return this.update(id, { title }); }

  async sendTaskCommand(id: string, cmd: TaskCommand) {
    if (cmd.type === "setModel") {
      this.update(id, { model: { modelId: cmd.modelId, provider: cmd.provider } });
      return;
    }
    if ("message" in cmd) this.append(id, "user", cmd.message);
    if (cmd.type === "retry" || "message" in cmd) this.reply(id, "模拟执行完成，可在看板查看结果。");
    const pending = this.tasks.get(id)?.pendingApprovalIds.length;
    this.update(id, { status: cmd.type === "archive" ? "archived" : pending ? "waiting_approval" :
      cmd.type === "abort" || cmd.type === "reopen" ? "waiting_input" : "completed" });
  }

  async loadTaskInterventions(id: string): Promise<TaskIntervention[]> {
    const task = this.tasks.get(id)!;
    return task.pendingApprovalIds.map(key => ({ id: key, taskId: id, title: "确认采用方案",
      message: "只更新演示任务的状态和对话。", kind: "confirm", status: "pending", createdAt: task.createdAt }));
  }

  async resolveIntervention(id: string, _key: string, decision: "approve" | "reject") {
    const ok = decision === "approve";
    this.update(id, { pendingApprovalIds: [], status: ok ? "completed" : "waiting_input" });
    this.reply(id, ok ? (this.id === "office" ? "已确认，布局调整完成。" : "已确认图标方案。") : "已拒绝，请补充修改要求。");
  }

  async loadModels() {
    return { models: {}, defaultModel: null, thinkingLevels: {}, thinkingLevelMaps: {}, thinkingLevelPins: {},
      modelList: [{ provider: "demo", id: "standard", name: "标准模型" }, { provider: "demo", id: "fast", name: "快速模型" }] };
  }

  subscribeTaskSummary(listener: Listener) {
    this.summaries.add(listener);
    return () => { this.summaries.delete(listener); };
  }
  subscribeTaskEvents(id: string, listener: Listener, connected?: (ok: boolean) => void) {
    this.events.set(id, listener);
    connected?.(true);
    return () => { this.events.delete(id); };
  }
}
