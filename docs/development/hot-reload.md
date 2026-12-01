# 开发启动与热加载

桌面前端使用 React、TypeScript 和 Vite，在 Tauri 的 WebView 中渲染。Rust 壳负责窗口、托盘、系统能力、IPC 和服务编排。

## 先复用现有实例

开始调试前核对工作树、前端端口和后端目标。同一工作树已有健康实例时，复用它的浏览器地址或 WebView。遇到端口冲突，先确认占用者。桌面原生开发进程可在 `app/desktop/` 执行 `node scripts/dev/processes.mjs --dry-run` 只读核对。该脚本识别桌面开发树，独立 Vite 预览仍需按实际启动路径核对。[桌面开发入口](../../app/desktop/scripts/dev/README.md)

| 调试内容 | 可用入口 |
| --- | --- |
| React 组件、CSS、布局或普通页面交互 | 用 Codex 内置浏览器打开当前工作树的 Vite 地址。需要启动时，在对应客户端目录运行 `pnpm dev`。 |
| 桌面 Web 与实际 Server 联调 | 核对现有 Vite 的 `/api` 代理与后端健康状态。默认目标为 `http://127.0.0.1:8000`，独立联调时用 `YF_API_PROXY` 指向目标 Server。 |
| 原生窗口、托盘、Rust IPC、权限或应用重启 | 复用对应的 Tauri 实例。需要启动或重启且任务已授权时，在对应壳目录运行 `pnpm tauri dev`。桌面目录为 `app/desktop/`，移动薄客户端目录为 `app/mobile/`。 |
| 服务端或 CLI | Server、Gateway 和移动后端各在模块目录运行 `pnpm dev`，CLI 在独立 workspace 执行 `pnpm cli`。桌面若使用 Node 构建产物，修改 Server 源码后按实际运行方式重建并重启对应服务。 |

桌面默认 Vite 端口为 `5173`，移动前端为 `1420`。Tauri 的 `build.beforeDevCommand` 负责启动 Vite，`build.devUrl` 与实际前端地址保持一致。桌面包装入口会回收核实过的旧开发进程，检查页面和截图时优先复用实例。[客户端入口](../../app/README.md)

## 前端 HMR

- React、TypeScript 和 CSS 由 Vite 局部更新。HMR 后的状态、订阅或样式异常先检查控制台，再完整刷新页面。初始化须支持刷新，订阅按生命周期释放。
- 前端内存只保留可丢失的界面临时状态。跨应用重启的数据写入权威数据源。
- Vite 保持 `clearScreen: false`，便于看到 Rust 编译错误。复用现有监听，范围过大时优先用 `.taurignore` 排除产物。

## Rust 自动重建与重启

- `pnpm tauri dev` 监视对应壳的 `src-tauri/` 与依赖 crate。Rust 改动触发重建与应用重启，`tauri::State`、线程、任务、锁和内存缓存按新进程初始化。
- 启动保持幂等，前端在短暂 IPC 中断后恢复查询、订阅与同步。修改构建脚本、权限、capabilities、插件或依赖后，若自动监听未生效，再重启对应开发入口。

## 按影响验收

- 在 Codex 内置浏览器打开当前开发实例的 Vite 地址，检查 HMR、DOM、控制台和网络请求，再实际操作受影响的按钮或键盘交互并截图。任务、审批等 HTTP 或 SSE 行为使用当前分支的前端和真实服务验收，并记录所用服务和测试数据来源。
- Rust IPC 在同一 Tauri 开发会话的 WebView 中验证桥接调用和结果。窗口、托盘、系统对话框、原生权限及重启恢复在对应实例验收。Rust 重载后核对新逻辑、旧实例回收和相关 IPC 恢复。
- 启动入口或冷启动行为变化时，验证一次完整启动。具体检查命令见[验证规范](verification.md)。

## 官方依据

- [Tauri 开发](https://v2.tauri.app/zh-cn/develop/)
- [Tauri 的 Vite 配置](https://v2.tauri.app/start/frontend/vite/)
