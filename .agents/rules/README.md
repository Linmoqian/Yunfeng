# 云枫项目规则

工程师当前指令优先。项目结构、技术栈和运行约定优先于通用工作流和专题技能。开始任务先阅读下列通用规则，再按修改范围查阅专项规则。文中的代码路径以仓库根目录为基准。

## 通用规则

| 规则 | 覆盖范围 |
| --- | --- |
| [协作与工作区保护](collaboration.md) | 身份、沟通、任务执行、确认边界、交付 |
| [Git 与敏感信息](git-security.md) | 精准提交、工作区保护、凭据与环境配置 |
| [工程结构与代码约束](engineering.md) | 目录、代码注释、并发与生命周期 |
| [测试与验收](verification.md) | 测试方法、截图、实测证据与验证命令 |

## 专项规则

| 修改范围 | 适用规则 |
| --- | --- |
| 前端页面、组件或状态 | [前端与界面](frontend.md) |
| 操作区、图标、菜单或窄窗口适配 | [工具栏与图标](ui-toolbar.md) |
| 内置浏览器调试、Tauri 与 Rust | [桌面薄壳与调试](desktop.md) |
| 移动端、Gateway 联通与设备权限 | [移动薄客户端](mobile.md) |
| API、IPC、兼容性与接口文档 | [接口契约](api.md) |
| 组件自动化、Pi SDK、科研任务与模型联调 | [Agent 与科研运行时](agent-runtime.md) |

## 维护与技能

- 项目规则统一维护在 `.agents/rules/`。新增主题时在这里登记，复用已有规则和[详细文档](../../docs/README.md)，避免多处维护相同内容。
- 工程改动按需读取 `.agents/skills/` 下的 `project-engineering` 和专题技能。桌面开发与原生验收使用 `yunfeng-native-control`、`hot-reload`，界面变更使用 `yunfeng-ui-simplification`。本地缺少技能时按对应规则和项目开发文档执行，明确未验证项。
- 通用工作流源自 Linmoqian/lin-workflow 的 `0567213c9d04ca28da5298231f2d67ae4a4b6295`（2026-10-13 接入）。`.githooks/` 与 `.pi/agents/` 说明仅适用于已配置相应设施的项目。云枫沿用现有提交检查与宿主子代理能力。
