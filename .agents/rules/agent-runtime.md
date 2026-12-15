# Agent 自动化与科研运行时

## 组件操作

- 优先复用现有自动化接口，让 Agent 和受信程序通过少量明确调用更新权威状态、触发组件渲染及操作。沿用权限与参数校验，新增能力同步维护调用类型、核心测试和[接口文档](api.md)。
- 开发 Agent 使用 `app_component`，受信程序使用 `server/src/agent/component-client.ts`。详见[组件 API](../../docs/api/2026-10-14-component-sharing.md)。
- 科研 Agent 通过 execute 中的 `update_component` 发布当前任务的报告进度、指标与结论。字段从真实项目报告读取，验收由 Runtime 附加。展示快照复用 TaskStore 和 SSE，避免独立科研状态源。见[科研组件更新](../../docs/api/2026-10-15-research-runtime.md#科研组件更新)。

## Pi SDK 与任务状态

- 科研模式使用 Pi 嵌入式 SDK，复用现有 Runtime、Hook、Context、Decision Engine、受控执行、验收、记忆和恢复机制。新增能力先核对安装版本的 SDK 开发文档与导出声明。
- SDK 接入集中于适配边界，领域阶段使用结构化契约。长期任务状态归 TaskStore，所有实验副作用经过 execute，完成状态由真实验收产生。Skill 和扩展按宿主信任和权限显式接入。
- 生物工作台真实模型联调使用本机 Pi 已配置的 DeepSeek，遵循任务授权和选区外发边界。模型回答与实际组件操作回执分别核对。

参考[科研架构](../../docs/development/2026-10-18-research-architecture.md)和[生物工作台接口](../../docs/api/2026-12-15-bioinformatics-workbench.md)。
