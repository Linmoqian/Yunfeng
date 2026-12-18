# Yunfeng 文档索引

本目录按当前实现、接口契约、工程规范和历史记录组织文档。2026-10-19 核对入口、科研职责、会话模式和维护命令；历史验收保留原日期与限制。

## 当前说明

- [运行架构](development/2026-10-15-runtime-architecture.md)：调用链、数据权威、Lin 目录、启动与验收边界。
- [LianAgent 资源接入](development/2026-10-15-lianagent-import.md)：依赖选择、技能来源与角色执行边界。
- [项目 README](../README.md)：目录与可执行命令。
- [Server README](../server/README.md)：Pi SDK 适配与独立配置。
- [科研架构](development/2026-10-18-research-architecture.md)：Pi SDK 与自研 Runtime、Hook、决策、执行、验收和恢复。
- [工具设计原则](development/2026-10-18-tool-design-principles.md)：读取、修改、终端、视界及调用仲裁。
- [云枫 UI 使用规范](development/2026-10-17-ui-library.md)：动画、胶囊和交互复用；开发审阅入口 `/dev/ui`。
- [团队节点](../team-service/README.md)：本机多节点启动、自动同步与断线恢复验证。
- [Agent 评估](api/agent-eval-report.md)：工作台 `/evaluation` 导入和比较评估报告。

变更实现时同步相应契约；历史记录保留当时结论，不作为当前能力说明。

## 开发规范（development/）

| 文档 | 说明 |
| --- | --- |
| [frontend.md](./development/frontend.md) | 前端模块化、组件规模与职责分层 |
| [rust.md](./development/rust.md) | Rust 与 Tauri 开发规范 |
| [desktop-shell.md](./development/desktop-shell.md) | 桌面 Tauri 外壳：托盘、后端编排、环境变量、Tauri 事件/命令契约 |
| [hot-reload.md](./development/hot-reload.md) | 前后端热加载（desktop 与 mobile 两个壳） |
| [verification.md](./development/verification.md) | 验证原则与页面验证方式 |
| [api-documentation.md](./development/api-documentation.md) | 接口文档模板与契约要求 |
| [code-comments.md](./development/code-comments.md) | 注释规范 |
| [concurrency.md](./development/concurrency.md) | 并发与线程约束 |
| [git-workflow.md](./development/git-workflow.md) / [github.md](./development/github.md) | Git 提交与 GitHub 流程 |
| [writing.md](./development/writing.md) | 写作与交付规范 |

## 接口契约（api/）

- [Agent Runtime 任务身份、检查点与恢复事件](api/2026-12-17-agent-runtime.md)、[旧任务兼容性预览](api/2026-12-17-runtime-migration.md)
- [达标后的探索和维护](api/2026-12-17-runtime-continuation.md)
- [科研分支批次与交付核验](api/2026-12-17-runtime-branches.md)
- [本机用户服务](api/2026-12-17-runtime-service.md)
- [本机任务控制、紧停与人工接管](api/2026-12-17-runtime-control.md)
- [科研授权与数据用途](api/2026-12-17-runtime-authority.md)
- [长期目标的独立验收](api/2026-12-17-runtime-acceptance.md)
- [Agent Runtime 技能评测与发布](api/2026-12-17-runtime-skills.md)
- [Agent Runtime 分区记忆与科研证据](api/2026-12-17-runtime-memory.md)
- [团队接单、委派与验收](api/2026-12-17-runtime-team.md)
- [科研执行槽、排队与恢复](api/2026-12-17-runtime-scheduler.md)
- [科研活动预算与周期结算](api/2026-12-17-runtime-budget.md)
- [本机信号、等待与资源观察](api/2026-12-17-runtime-signals.md)
- [科研推理与中断恢复](api/2026-12-17-research-recovery.md)、[作业回执、核对与文件补交](api/2026-12-17-job-recovery.md)
- [主体登记与任务归属](api/2026-12-17-runtime-profiles.md)
- [检查点投递、确认与重投](api/2026-12-17-runtime-delivery.md)

- [backend-api.md](./api/backend-api.md)：yunfeng-server 任务 / 会话 / 审批 API
- [个人智能体记忆、授权与工作流](api/2026-12-15-personal-agent.md)说明跨会话偏好、任务审批、恢复与触发配置。
- [科研自主任务](api/2026-10-15-research-runtime.md)：本地四阶段闭环、事件等待、授权、记忆与恢复。
- [科研执行边界](api/2026-10-18-research-execution.md)、[核心工具](api/2026-10-18-research-tools.md)、[文献检索](api/2026-10-19-research-literature.md)：TS 编排与 Rust 执行、权重仲裁、来源保留及双源比较约束。
- [gateway.md](./api/gateway.md)：yunfeng-gateway 代理路径、认证与事件流
- [组件共享](api/2026-10-14-component-sharing.md)、[本地协作](api/2026-10-14-collaboration-action.md)、[终端](api/2026-10-14-terminal-action.md)
- [组件聚焦](api/2026-10-16-component-focus.md)、[交互反馈](api/2026-10-16-component-interaction.md)、[单轮文件统计](api/2026-10-16-round-changes.md)
- [团队节点与成员接口](api/2026-10-17-team-node.md)、[程序实例与能力目录](api/2026-12-15-program-discovery.md)、[成员继承 SDK](../team-service/sdk/README.md)
- [原生硬件服务和本机状态接口](api/2026-12-15-hardware-service.md)、[无窗口硬件站 CLI](api/2026-12-15-hardware-cli.md)
- [文稿图片](api/2026-10-14-paper-assets.md)、[PDF 导出](api/2026-10-14-paper-pdf.md)

## 设计（design/）

- [云枫 Agent Runtime 架构升级完整设计规格](./design/2026-12-17-agent-runtime-spec.md)记录四类业务的持久化工作流、事件驱动与主动探索边界，配套[本地 TDD 执行与验收计划](./development/2026-12-17-agent-runtime-execution.md)跟踪 P0 至 P9。
- [macOS 开发交接](./development/2026-12-18-agent-runtime-macos-handoff.md)给出 Codex 接续指令、分支核对、未完成的回归及隔离启动步骤。

- [嵌入式工作台与原生硬件服务](./design/2026-12-15-embedded-workbench.md)记录程序成员、跨机授权、串口、固件和 CAN 的首版设计。[TDD 执行与验收计划](./development/2026-12-15-embedded-workbench-execution.md)按 HW-01 至 HW-40 跟踪实施依赖和验收证据。
- [个人 Agent 开发需求](./design/2026-12-15-personal-agent-requirements.md)涵盖个性化、记忆、工作流、权限和评测，按 PA-01 至 PA-10 列出术语与验收条件。
- [个人智能体开发规格](./design/2026-12-15-personal-agent-spec.md)列出用户故事、实现决策、真实模型首轮验收和分阶段交付条件。
- [yunfeng-mobile-backend.md](./design/yunfeng-mobile-backend.md)：移动后端（配对 / RustDesk sidecar）设计
- [yunfeng-mobile-roadmap.md](./design/yunfeng-mobile-roadmap.md)：移动端功能补齐计划
- [yunfeng-mobile-taskboard-mobile.md](./design/yunfeng-mobile-taskboard-mobile.md)：任务看板移动端适配计划
- [plugin-system.md](./design/plugin-system.md)、[ui-language.md](./design/ui-language.md)
- [共享 UI](../packages/ui/README.md)、[设计变量](../packages/design-tokens/README.md)：桌面与移动共用组件、动效和品牌资源，CLI 共用语义色；桌面 [ThemeProvider](../yunfeng/web/src/theme/ThemeProvider.tsx)映射 Ant Design。
- [全天候个人 Agent 设计稿](design/2026-11-30-personal-agent.md)：值守、长程任务、自主探索、Agent 接口及验收提案。
- [桌面工作台设计预览](design/workbench-preview/README.md)：项目任务看板、正文阅读与右栏就地审阅。
- [全天候 Agent 机制设计](design/agent-runtime/README.md)：Hook 自动触发、唤起、上下文压缩、记忆、流程、目标和 Agent 接口。
- [全天候 Agent 架构图](architecture/README.md)：任务全程、系统分层、故障恢复和七项机制的 PNG 与可编辑源图。
- [Codex Tauri 调试插件设计稿](design/2026-11-30-codex-tauri-dev-plugin.md)：开发全流程、日志、截图、交互、性能口径及官方资料。
- [工作台交互设计](design/workbench-interaction.md)　用户选择、作业验收、各方联动、消息更新与待处理信息。
- [科研关系图谱](design/research-relation-graph.md)：研究目标、分组、探索和实验的横向排版。
- [智能体团队与任务看板](design/agent-team-taskboard.md)：开发任务的团队触发、成员沟通和看板回执。
- [机器人遥测适配器](design/robot-telemetry-adapters.md)：网线与 Wi‑Fi 接入设备网关，读取机械臂关节和车辆坐标。
- [插件设计](design/plugin-system.md)、[早期工作台视觉与交互提案](design/ui-language.md)

## 历史对话与迁移记录

按主题归档工程师与助手关于 Yunfeng 编码 Agent 的完整对话，正文保留原话：

1. [愿景与 pi 设计哲学](./01-愿景与-pi-设计哲学.md)
2. [结合 pi-code-agent 的架构方案](./02-结合-pi-code-agent-的架构方案.md)
3. [个人工作流需求与系统设计](./03-个人工作流需求与系统设计.md)
4. [对话归档方式](./04-对话归档方式.md)

迁移记录：

- [个人工作区迁移](development/2026-10-13-personal-workspace.md)
- [本地协作迁移](development/2026-10-14-collaboration-migration.md)
- [论文写作接入](development/2026-10-14-paper-writing.md)
- [原生交互审计](development/interaction-audit-2026-10-14.md)
- [个人智能体分阶段验收](development/2026-12-15-personal-agent-validation.md)区分真实模型答复、程序回归和未验证范围。
- [科研真实模型与暂停恢复](development/2026-10-18-research-live-acceptance.md)、[四工具闭环](development/2026-10-18-research-core-tools-live.md)、[文献检索闭环](development/2026-10-19-research-literature-live.md)

## 文档维护

说明与接口以当前源码、配置和真实验收为依据。修改能力时同步权威契约，其他入口引用该契约；历史记录保留当时环境和局限。`TODO.md` 中完成项标记完成并保留历史，当前待办写明剩余动作和验收条件。

在仓库根目录运行 `pnpm check:docs`；检查器自身回归使用 `pnpm test:docs`。检查范围包含 `docs/` 的 Markdown/MDX、根目录规则文档与各应用模块 README，跳过依赖、构建产物、第三方源码和技能正文。仅检查普通内联链接的本地文件目标，不验证远程服务、标题锚点、引用式链接或能力事实。`docs/01` 至 `04` 历史对话中的 `../pi/` 检出链接按原话保留，其余失效链接仍报错。

## 归档约定

- 按讨论主题拆分文件。
- 同一主题内按时间顺序排列。
- `工程师` 与 `助手` 标识发言者。
- 中断后重新提交的内容也单独保留。

- [分子对接示例](api/2026-11-30-biology-docking.md)　桌面端调用本地 Vina 复算固定示例。
- [团队协作流程](design/team-collaboration-workflow.md)涵盖建队、成员添加、邀请、受邀节点加入和成员关系调整。
- [团队共享上下文与运行时](design/team-context-and-runtimes.md)涵盖上下文积木、Agent 插件、设备与实体机器人 MCP，以及运行时传输。
- [任务看板协作](design/taskboard-collaboration.md)说明人和 Agent 如何围绕任务共享进展、决定和结果。
- [生物学研究语言](design/biology-research-language.md)　密码子与氨基酸方格，以及基因组和时空转录组结果的显示语义。
