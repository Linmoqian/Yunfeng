---
name: hot-reload
description: >-
  前后端热加载规范。选择并复用 Vite 或 Tauri 开发实例，核对后端连接、Rust 重启与验证范围。在调试联调、热更新异常或开发入口时加载。
---

# 前后端热加载规范

以[开发启动与热加载](../../../docs/development/hot-reload.md)为准，按改动范围选择验证入口。

1. 先确认同一工作树已有实例，核对前端端口和实际后端。桌面原生进程可在 `app/desktop/` 用 `node scripts/dev/processes.mjs --dry-run` 只读核对。
2. React、CSS 和页面交互在现有 Vite 地址用 Codex 内置浏览器验证。桌面 Web 联调使用现有 `/api` 代理，需要指定后端时使用 `YF_API_PROXY`。
3. 涉及原生窗口、Rust IPC、权限或重启恢复时，优先复用已运行的 Tauri。需要启动或重启且任务已授权时，在对应壳目录运行 `pnpm tauri dev`。Rust 重载后核对实际进程和受影响的 IPC。
4. HMR 异常先检查控制台和连接，再刷新页面。入口、权限、插件或依赖未被重载时，重启对应进程。按[验证规范](../../../docs/development/verification.md)检查受影响路径并记录证据。
