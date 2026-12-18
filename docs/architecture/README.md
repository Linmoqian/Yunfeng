# Yunfeng 架构图

## 全天候 Agent

这组图用于评审已提出的运行机制。任务全程以训练对照、独立验收和论文证据为示例。图中新增机制标为设计提案，依据[产品设计](../design/2026-11-30-personal-agent.md)和[七项机制设计](../design/agent-runtime/README.md)。

![全天候 Agent 任务全程](agent-runtime-overview.png)

| 图 | PNG | 可编辑源文件 |
| --- | --- | --- |
| 产品概念、双模式与任务看板 | [预览](agent-product-concepts.png) | [Excalidraw](agent-product-concepts.excalidraw) |
| 任务看板与论文原文实现路径 | [预览](agent-design-implementation.png) | [Excalidraw](agent-design-implementation.excalidraw) |
| 科研唤起与项目交办的持久化 | [预览](agent-durable-intake.png) | [Excalidraw](agent-durable-intake.excalidraw) |
| 科研任务全程示例 | [预览](agent-runtime-overview.png) | [Excalidraw](agent-runtime-overview.excalidraw) |
| 科研资料、引用与写作 | [预览](agent-research-literature-writing.png) | [Excalidraw](agent-research-literature-writing.excalidraw) |
| 论文工作台，从证据到可审阅稿件 | [预览](paper-writing-workbench.png) | [Excalidraw](paper-writing-workbench.excalidraw) |
| 科研系统分层与外部接入 | [预览](agent-system-layers.png) | [Excalidraw](agent-system-layers.excalidraw) |
| 故障恢复与作业对账 | [预览](agent-failure-recovery.png) | [Excalidraw](agent-failure-recovery.excalidraw) |
| Hook 自动触发 | [预览](agent-hook-trigger.png) | [Excalidraw](agent-hook-trigger.excalidraw) |
| Agent 唤起 | [预览](agent-wake-up.png) | [Excalidraw](agent-wake-up.excalidraw) |
| 上下文压缩 | [预览](agent-context-compression.png) | [Excalidraw](agent-context-compression.excalidraw) |
| 记忆 | [预览](agent-memory.png) | [Excalidraw](agent-memory.excalidraw) |
| 执行流程 | [预览](agent-workflow.png) | [Excalidraw](agent-workflow.excalidraw) |
| 目标树与验收 | [预览](agent-goals.png) | [Excalidraw](agent-goals.excalidraw) |
| 各类 Agent 接口 | [预览](agent-interfaces.png) | [Excalidraw](agent-interfaces.excalidraw) |

圆形表示入口、事件或结束，菱形表示判断和分流，矩形表示模块和处理步骤。图例随各张图保留，箭头说明事实、命令和回执的方向。

修改架构时同步更新源图和 PNG，在 Codex 内置浏览器打开对应的可编辑画布，与工程师一起核对中文、节点与连线。图中的设计关系需与相应机制设计保持一致。

## Codex Tauri 开发调试插件

| 图 | PNG | 可编辑源文件 |
| --- | --- | --- |
| Tauri 开发闭环 | [预览](codex-tauri-dev-loop.png) | [Excalidraw](codex-tauri-dev-loop.excalidraw) |
| 调试插件的分层与证据流 | [预览](codex-tauri-dev-plugin.png) | [Excalidraw](codex-tauri-dev-plugin.excalidraw) |

能力设计、性能口径和官方资料见[插件设计稿](../design/2026-11-30-codex-tauri-dev-plugin.md)。

## 工作台、科研图谱、团队与设备

- [工作台交互 PNG](workbench-interaction.png) · [SVG](workbench-interaction.svg) · [Excalidraw 源图](workbench-interaction.excalidraw) · [设计说明](../design/workbench-interaction.md)
- [科研关系图谱 PNG](research-relation-graph.png) · [SVG](research-relation-graph.svg) · [Excalidraw 源图](research-relation-graph.excalidraw) · [设计说明](../design/research-relation-graph.md)
- [智能体团队与任务看板 PNG](agent-team-taskboard.png) · [SVG](agent-team-taskboard.svg) · [Excalidraw 源图](agent-team-taskboard.excalidraw) · [设计说明](../design/agent-team-taskboard.md)
逐图确认对应的设计文档，在讲解该流程或结构的章节用相对路径嵌入 PNG，图注链接同版 SVG 和可编辑 Excalidraw 源图。图有更新时，同步更新对应章节和导出文件，并从设计正文检查图片和链接。此页用于按名称查找架构图。
- [机器人遥测适配器 PNG](robot-telemetry-adapters.png) · [Excalidraw 源图](robot-telemetry-adapters.excalidraw) · [设计说明](../design/robot-telemetry-adapters.md)
- [团队协作全程 PNG](team-collaboration-workflow.png) · [SVG 矢量图](team-collaboration-workflow.svg) · [Excalidraw 源图](team-collaboration-workflow.excalidraw) · [设计说明](../design/team-collaboration-workflow.md)
- [团队共享上下文与运行时 PNG](team-context-and-runtimes.png) · [SVG 矢量图](team-context-and-runtimes.svg) · [Excalidraw 源图](team-context-and-runtimes.excalidraw) · [设计说明](../design/team-context-and-runtimes.md)
