/* 单个组件工具覆盖读取、更新和显示；工具结果保持简短，渲染由应用负责。
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { Type, StringEnum } from "@earendil-works/pi-ai";
import { defineTool } from "./sdk.js";
import { applicationComponents, type ComponentClient, type ComponentId } from "./component-client.js";

const targets = {
  writing: ["component", "name", "body"],
  resources: ["component", "view", "files"],
} as const satisfies Record<ComponentId, readonly string[]>;
const focusTargets = [...new Set(Object.values(targets).flat())];

const closed = { additionalProperties: false };
const document = Type.Object({ name: Type.String(), body: Type.String() }, closed);
const reference = Type.Object({
  id: Type.String(), title: Type.String(), citation: Type.String(), url: Type.String(), notes: Type.String(),
  text: Type.Optional(Type.String()), pdfAssetId: Type.Optional(Type.String()),
}, closed);
const dataFile = Type.Object({ id: Type.String(), name: Type.String(), content: Type.String() }, closed);
const file = Type.Object({
  name: Type.String(), size: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
}, closed);

// 保持工具顶层为普通对象，避免要求模型服务支持条件 Schema。
const fields = {
  writing: {
    name: Type.Optional(Type.String()), body: Type.Optional(Type.String()),
    analysis: Type.Optional(document), literature: Type.Optional(document), design: Type.Optional(document),
    references: Type.Optional(Type.Array(reference, { maxItems: 200 })),
    dataFiles: Type.Optional(Type.Array(dataFile, { maxItems: 20 })),
  },
  resources: {
    view: Type.Optional(StringEnum(["文件", "图片", "视频", "结果"] as const)),
    files: Type.Optional(Type.Array(file, { maxItems: 200 })),
  },
} satisfies Record<ComponentId, object>;

export function nativeComponentTools(client: ComponentClient | undefined = applicationComponents()) {
  if (!client) return [];
  return [defineTool({
    name: "app_component", label: "应用组件", executionMode: "sequential",
    description: "操作文稿 writing 或资源 resources。需要展示时用 open，可同时提交 patch。focus 显示指针提示，不抢输入焦点，结束后用 blur 清除。",
    promptSnippet: "操作应用内的文稿与资源。",
    promptGuidelines: [
      "修改前用 app_component read 核对原文，保留工程师已有内容。用 focus 标示操作区域。不要在聊天中重复完整工具结果。",
      "操作前查 status。工程师正在编辑、已让权、反馈未知或收到 COMPONENT_BUSY、INTERACTION_UNAVAILABLE 时停止，等待工程师结束后重新读取，避免连续重试。",
      "写入或聚焦后，只有 status 确认 rendered 且 renderedRevision 与业务版本一致，才能说已显示。指针版本仅表示聚焦状态。",
    ],
    parameters: Type.Object({
      component: StringEnum(["writing", "resources"] as const),
      action: StringEnum(["read", "status", "patch", "open", "close", "focus", "blur"] as const),
      target: Type.Optional(StringEnum(focusTargets, { description: "focus 区域" })),
      patch: Type.Optional(Type.Object({ ...fields.writing, ...fields.resources }, closed)),
    }, { additionalProperties: false }),
    async execute(_id, { component, action, patch, target }, signal) {
      if (signal?.aborted) throw new Error("组件操作已取消");
      if (action === "patch" && !patch) throw new Error("patch 操作需要 patch 字段");
      if (!["patch", "open"].includes(action) && patch) throw new Error("该操作不接受 patch 字段");
      if (action !== "focus" && target !== undefined) throw new Error("该操作不接受 target 字段");
      const allowed: readonly string[] = targets[component];
      if (target !== undefined && !allowed.includes(target)) {
        throw new Error(`${component} 的 target 可选 ${allowed.join("、")}`);
      }
      if (patch && Object.keys(patch).some(key => !Object.hasOwn(fields[component], key))) {
        throw new Error(`${component} 的 patch 仅接受 ${Object.keys(fields[component]).join("、")}`);
      }
      const snapshot = action === "patch" ? await client.patch(component, patch!)
        : action === "open" ? await client.open(component, patch)
        : action === "focus" ? await client.focus(component, target) : await client[action](component);
      const summary = { component, action, ...(snapshot && "revision" in snapshot ? { revision: snapshot.revision } : {}), ...(snapshot && "target" in snapshot ? { target: snapshot.target } : {}) };
      const text = JSON.stringify(["read", "status"].includes(action) ? snapshot : summary);
      return { content: [{ type: "text" as const, text: text.length > 32000 ? `${text.slice(0, 32000)}\n[内容已截断，完整快照可通过组件 SDK 读取]` : text }], details: summary };
    },
  })];
}
