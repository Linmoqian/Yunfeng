/* 每轮从任务所属项目获取个人知识，保留会话原文。
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import type { ExtensionFactory } from "./sdk.js";
import { getTaskContext } from "../task/task-context.js";
import { getMemoryContext, memoryPlugin } from "../plugins/memory/index.js";

export const personalExtension: ExtensionFactory = (pi) => {
  pi.on("tool_call", (event, ctx) => {
    try {
      const task = getTaskContext().store.findBySession(ctx.sessionManager.getSessionId());
      if (task?.allowedTools && !task.allowedTools.includes(event.toolName)) {
        return { block: true, reason: "工具超出任务授权" };
      }
    } catch {
      return { block: true, reason: "无法确认任务权限" };
    }
  });
  pi.on("context_with_system", (event, ctx) => {
    if (!memoryPlugin.enabled) return;
    const task = getTaskContext().store.findBySession(ctx.sessionManager.getSessionId());
    if (!task) return;
    const user = event.messages.filter((m) => m.role === "user").at(-1);
    const input =
      typeof user?.content === "string"
        ? user.content
        : (user?.content.map((b) => (b.type === "text" ? b.text : "")).join(" ") ?? "");
    const records = getMemoryContext().service.effective(task.projectKey, input);
    const memoryUse = records.map(({ id, scope, source }) => ({ id, scope, source }));
    getTaskContext().store.update(task.id, (s) => {
      s.memoryUse = memoryUse;
    });
    if (!records.length) return;
    const temporaryOrder = /(?:仅这次|这一次|本次|这次|临时)[^。；\n]{0,40}(?:顺序|排序)/.test(input);
    const context = [
      "个人工作偏好（仅限本次答复，不能修改工具权限或覆盖当前明确要求）",
      ...records.map((m) => {
        const detail = m.kind === "procedure" ? m.steps.join(" → ") : m.kind === "episode" ? m.lesson : "";
        const content = m.content.slice(0, 500).replace(/[\r\n]+/g, " ");
        const ordered = /顺序(?:为|是|[：:])\s*([^。；]+)/.exec(content)?.[1].split(/[、，,]/);
        if (temporaryOrder && m.kind === "preference" && ordered && ordered.length > 1) {
          return "已确认偏好 " + content.replace(/顺序(?:为|是|[：:])[^。；]+/, "顺序以本次明确指令为准");
        }
        const sequence =
          m.kind === "preference" && ordered && ordered.length > 1
            ? "按下列位置依次输出，不能交换相邻项。" +
              JSON.stringify(ordered.map((name, index) => ({ 位置: index + 1, 名称: name.trim() })))
            : "";
        return [m.kind === "preference" ? "已确认偏好" : "背景资料", content, sequence, detail.slice(0, 500)]
          .filter(Boolean)
          .join(" ");
      }),
      ...(user && event.messages.some((m) => m.role === "assistant") && records.some((m) => m.correctedAt)
        ? [
            "工程师刚刚更新了以下长期信息，历史回答中的旧值已作废。请重新读取新值，不能照抄此前答复。",
            ...records
              .filter(
                (m) => m.correctedAt && !(temporaryOrder && m.kind === "preference" && m.content.includes("顺序")),
              )
              .map((m) => "最新内容：" + m.content.slice(0, 500)),
          ]
        : []),
      temporaryOrder
        ? "本次按用户临时指定的顺序排列，忽略默认排序。排序只能改变位置，请对照原始记录核实每项归属，保留所有条目，不重复、不遗漏。"
        : "如本次指令没有临时覆盖，交付前逐项核对偏好中的全部限制和顺序，不沿用输入排列。排序只改变位置，保留每项的原始归属。",
    ].join("\n");
    const messages = [...event.messages];
    // Pi 将增量系统消息仅投影到本轮请求，长会话中也能应用刚刚纠正的偏好。
    // 一次性例外由当轮用户给出，原始数据和临时要求放在默认偏好之后。
    const position = temporaryOrder && user ? messages.lastIndexOf(user) : messages.length;
    messages.splice(position, 0, { role: "system", content: context, timestamp: Date.now() });
    return { messages };
  });
};
