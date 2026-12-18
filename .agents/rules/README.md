# 云枫项目规则

工程师当前指令优先。开始任务先读 01–06，再按改动范围读对应专项规则。可机械检查的约束由 `pnpm check:quality`（[source-rules.mjs](../../scripts/source-rules.mjs)）、`pnpm check:docs` 与 [质量工作流](../../.github/workflows/quality.yml) 强制执行，规则文件只保留无法自动判定的协作、架构、安全与验收判断。

## 01–06 通用规则

| 规则 | 覆盖范围 |
| --- | --- |
| [01 协作与工作区保护](01-collaboration.md) | 沟通约定、须确认的高风险边界、工作区保护 |
| [02 代码质量与门禁](02-code-quality.md) | 文档与测试驱动、内聚与拆分判断、门禁纪律 |
| [03 工程结构](03-engineering.md) | 文件头注释、并发与生命周期 |
| [04 可维护性与状态](04-maintainability.md) | 职责分层、单一写入方、切换与存储恢复 |
| [05 测试与验收](05-verification.md) | 分层验证策略、实机截图与未验证项汇报 |
| [06 Git 与敏感信息](06-git-security.md) | 提交规范、破坏性操作边界、凭据脱敏 |

## 10–19 接口与运行时，20–29 客户端

| 专项规则 | 修改范围 | 开发前查阅 |
| --- | --- | --- |
| [10 接口契约](10-api.md) | Server、Gateway、IPC | [接口索引](../../docs/README.md)、[文档模板](../../docs/development/api-documentation.md) |
| [11 Agent 与科研运行时](11-agent-runtime.md) | server/src/agent、server/src/research | [运行架构](../../docs/development/2026-10-15-runtime-architecture.md)、[科研架构](../../docs/development/2026-10-18-research-architecture.md) |
| [12 提示词与上下文注入](12-prompt-context.md) | 设计或修改提示词、上下文组装与模型请求 | [运行架构](../../docs/development/2026-10-15-runtime-architecture.md) |
| [20 前端与界面](20-frontend.md) | yunfeng/web/src、packages/ui | [前端分层](../../docs/development/frontend.md)、[组件库](../../docs/development/2026-10-17-ui-library.md) |
| [21 工具栏与图标](21-ui-toolbar.md) | 各端操作区、菜单和布局 | [组件库](../../docs/development/2026-10-17-ui-library.md) |
| [22 桌面薄壳与调试](22-desktop.md) | yunfeng/desktop/src-tauri、WebView | [桌面外壳](../../docs/development/desktop-shell.md)、[热加载](../../docs/development/hot-reload.md) |
| [23 移动薄客户端](23-mobile.md) | yunfeng/moblie、gateway | [移动工作区](../../yunfeng/moblie/README.md)、[移动后端设计](../../docs/design/yunfeng-mobile-backend.md)、[Gateway 契约](../../docs/api/gateway.md) |
