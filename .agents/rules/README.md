# 云枫项目规则

工程师当前指令优先。项目结构、技术栈和运行约定优先于通用工作流和专题技能。开始任务先阅读下列通用规则，再按修改范围查阅专项规则。文中的代码路径以仓库根目录为基准。

## 01–06 通用规则

| 规则 | 覆盖范围 |
| --- | --- |
| [01 协作与工作区保护](01-collaboration.md) | 身份、任务边界、确认事项 |
| [02 代码质量与 CI 门禁](02-code-quality.md) | 文档驱动、测试驱动、严格类型、合并条件 |
| [03 工程结构](03-engineering.md) | 目录、注释、并发 |
| [04 可维护性与状态](04-maintainability.md) | 依赖方向、单一写入源、兼容与恢复 |
| [05 测试与验收](05-verification.md) | 日常快检、回归和实测证据 |
| [06 Git 与敏感信息](06-git-security.md) | 精准提交、凭据和环境配置 |

## 10–19 接口与运行时，20–29 客户端

| 专项规则 | 修改范围 | 开发前查阅 |
| --- | --- | --- |
| [10 接口契约](10-api.md) | Server、Gateway、IPC | [接口索引](../../docs/README.md)、[文档模板](../../docs/development/api-documentation.md) |
| [11 Agent 与科研运行时](11-agent-runtime.md) | server/src/agent、server/src/research | [运行架构](../../docs/development/2026-10-15-runtime-architecture.md)、[科研架构](../../docs/development/2026-10-18-research-architecture.md) |
| [12 提示词与上下文注入](12-prompt-context.md) | 设计或修改提示词、上下文组装与模型请求 | [运行架构](../../docs/development/2026-10-15-runtime-architecture.md) |
| [20 前端与界面](20-frontend.md) | yunfeng/web/src、packages/ui | [前端分层](../../docs/development/frontend.md) |
| [21 工具栏与图标](21-ui-toolbar.md) | 各端操作区、菜单和布局 | [组件库](../../docs/development/2026-10-17-ui-library.md) |
| [22 桌面薄壳与调试](22-desktop.md) | yunfeng/desktop/src-tauri、WebView | [桌面外壳](../../docs/development/desktop-shell.md)、[热加载](../../docs/development/hot-reload.md) |
| [23 移动薄客户端](23-mobile.md) | yunfeng/moblie、gateway，含手机与平板的导航、看板和团队样式 | [移动工作区](../../yunfeng/moblie/README.md)、[移动后端设计](../../docs/design/yunfeng-mobile-backend.md)、[Gateway 契约](../../docs/api/gateway.md) |

## 维护与技能

- 项目规则统一维护在 `.agents/rules/`。新增主题时在这里登记，复用已有规则和[详细文档](../../docs/README.md)，避免多处维护相同内容。
- 工程改动按需读取 `.agents/skills/` 下的 `project-engineering` 和专题技能。桌面开发与原生验收使用 `yunfeng-native-control`、`hot-reload`，界面变更使用 `yunfeng-ui-simplification`。本地缺少技能时按对应规则和项目开发文档执行，明确未验证项。
- 通用工作流源自 Linmoqian/lin-workflow 的 `0567213c9d04ca28da5298231f2d67ae4a4b6295`（2026-10-13 接入）。`.githooks/` 与 `.pi/agents/` 说明仅适用于已配置相应设施的项目。云枫沿用现有提交检查与宿主子代理能力。
