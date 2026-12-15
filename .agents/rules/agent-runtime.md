# Agent 自动化与科研运行时

## 自动化接口

- 复用[组件接口](../../docs/api/2026-10-14-component-sharing.md#agent-与程序入口)，用最少调用操作权威状态。
- 按 `no-prose` 将可判定约束写入类型、参数 Schema 和执行校验。用[违规用例](../../server/test/component-tool.test.ts)证明拦截生效后，移除重复提示。
- 保留风险判断、权限、用户让权和回执要求。写入成功后仍须核实界面呈现。
- [科研展示](../../docs/api/2026-10-15-research-runtime.md#科研组件更新)保留报告来源、Runtime 验收和任务隔离。

## Pi SDK 与任务状态

- 科研模式使用 Pi 嵌入式 SDK，复用现有 Runtime、Hook、Context、Decision Engine、受控执行、验收、记忆和恢复机制。新增能力先核对安装版本的 SDK 开发文档与导出声明。
- SDK 接入集中于适配边界，领域阶段使用结构化契约。长期任务状态归 TaskStore，所有实验副作用经过 execute，完成状态由真实验收产生。Skill 和扩展按宿主信任和权限显式接入。
- 生物工作台真实模型联调使用本机 Pi 已配置的 DeepSeek，遵循任务授权和选区外发边界。模型回答与实际组件操作回执分别核对。

参考[科研架构](../../docs/development/2026-10-18-research-architecture.md)和[生物工作台接口](../../docs/api/2026-12-15-bioinformatics-workbench.md)。
