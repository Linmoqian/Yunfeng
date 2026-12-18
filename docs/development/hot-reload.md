# 开发启动与热加载

桌面前端使用 React、TypeScript 和 Vite，在 Tauri 的 WebView 中渲染。Rust 壳负责窗口、托盘、系统能力、IPC 和服务编排。

- 桌面 Web UI 日常开发先用内置浏览器打开 Vite 页面。按[桌面开发入口](../../yunfeng/desktop/scripts/dev/README.md)独立启动 Server 和 Vite，即可调试科研任务、可视化和模型问答。
- Rust/Tauri 作为桌面薄壳。新业务状态和模型权限放在 Server，视图与交互放在 TypeScript。窗口、托盘、系统集成和确需原生权限的能力通过适配器接入，浏览器不依赖 Rust 进程。
- 需要桌面壳联调时使用项目定义的 `pnpm tauri dev`，由 Tauri CLI 同时管理前端开发服务器和 Rust 应用进程。
- 仓库现有两个 Tauri 壳，入口分别位于 `yunfeng/desktop/`（桌面端 Web UI + 托盘 + 后端编排）与 `yunfeng/moblie/`（移动端薄客户端 + 系统通知）。改哪个壳的前端或 Rust 代码就在哪个目录执行 `pnpm tauri dev`；两者互不关联，不要混用目录。
- `tauri.conf.json` 的 `build.beforeDevCommand` 启动 Vite，`build.devUrl` 必须与 Vite 的开发地址和端口一致。
- 不额外编写重复的文件监听或进程守护脚本；确有性能问题时，优先使用 `.taurignore` 排除生成文件、构建产物等无关路径。
- Vite 设置 `clearScreen: false`，避免前端刷新覆盖 Rust 编译错误。
- Server、Gateway 和移动后端各自在模块目录运行 `pnpm dev`；CLI 在独立 workspace 执行 `pnpm cli`。桌面优先执行 Node 构建产物，Server 源码修改需重新构建并重启服务，不受 Vite HMR 或 Rust 监听管理。

## 前端 HMR

- React、TypeScript 和 CSS 由 Vite 局部更新。HMR 后的状态、订阅或样式异常先检查控制台，再完整刷新页面。初始化须支持刷新，订阅按生命周期释放。
- 前端内存只保留可丢失的界面临时状态。跨应用重启的数据写入权威数据源。
- Vite 保持 `clearScreen: false`，便于看到 Rust 编译错误。复用现有监听，范围过大时优先用 `.taurignore` 排除产物。

## Rust 自动重建与重启

- `tauri dev` 监视对应目录的 `src-tauri/`（`yunfeng/desktop/src-tauri/` 或 `yunfeng/moblie/src-tauri/`）及其工作区依赖 crate；Rust 变更后自动重新编译并重启应用。
- Rust 侧属于“自动重建并重启”，不是进程内热替换；重启后 `tauri::State`、线程、任务、锁和内存缓存均视为失效。
- 启动流程必须幂等；持久状态写入明确的文件或数据库，临时状态不得假定能够跨重启保留。
- 前端必须处理 IPC 短暂中断和窗口重载，启动后重新建立必要的查询、订阅与状态同步。
- 修改构建脚本、权限、capabilities、插件或依赖后，如果自动监听未生效，应完整停止并重新执行开发命令。

## 按影响验收

涉及桌面壳的改动至少验证以下路径：

1. 修改一个 React 组件或 CSS Module，确认界面由 Vite HMR 更新且无重复订阅。
2. 修改一个 Rust command，确认终端完成重新编译、应用自动重启且新逻辑生效。
3. 在 Rust 重启后执行一次前后端交互，确认前端能恢复 IPC 调用和必要状态。
4. 完整停止并重新启动开发命令，确认结果不依赖上一次 HMR 或进程内状态。

## 官方依据

- [Tauri 开发](https://v2.tauri.app/zh-cn/develop/)
- [Tauri 的 Vite 配置](https://v2.tauri.app/start/frontend/vite/)
