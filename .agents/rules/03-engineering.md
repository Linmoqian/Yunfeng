# 工程结构与代码约束

## 项目布局

- 项目使用 pnpm workspace，命令以实际宿主和项目脚本为准。[客户端](../../yunfeng/README.md)统一放在 `yunfeng/`。桌面端位于 `desktop/`，Web 前端位于 `web/`，官网位于根目录 `site/`，移动端位于 `moblie/`，独立 CLI 位于仓库根目录的 `cli/`。移动后端与历史原型分别位于 `yunfeng/moblie/backend/` 和 `yunfeng/moblie/legacy/`。共享服务继续位于项目根目录下的各自模块。
- 新建 Tauri 外壳时使用官方生成器 `npm create tauri-app@latest`，选择 React + TypeScript + Vite 模板。已有应用复用现有入口和组件。

## 代码注释

- 代码文件顶部注明功能、`Created on <代码更新时间>` 和 `@author: https://github.com/Linmoqian`。
- 注释解释约束、风险和取舍，行为变化时同步更新。公共 API 使用对应语言的文档注释，描述契约和失败条件。
- `TODO` 与 `FIXME` 写明原因及可执行的后续条件。禁止保留大段注释掉的代码。详见[代码注释规范](../../docs/development/code-comments.md)。

## 并发与生命周期

- UI、状态编排和短任务默认单线程。I/O 优先使用异步，CPU 并行须有需求或测量依据。限制并发量并提供背压。
- 禁止跨 `await` 持锁。任务须支持必要的取消、超时和退出回收。引入并发依赖遵循[确认边界](01-collaboration.md)。详见[并发与线程](../../docs/development/concurrency.md)。
