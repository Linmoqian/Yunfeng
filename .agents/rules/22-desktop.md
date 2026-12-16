# 桌面薄壳与调试

## 开发入口

- 日常 Web UI 调试使用内置浏览器打开 Vite 页面。按[调试入口](../../yunfeng/desktop/scripts/dev/README.md)连接 Server，优先复用已有实例。浏览器入口可独立于 Rust 进程运行。
- 视图和交互放在 TypeScript，新增业务状态、模型权限和任务逻辑放在 Server。Rust/Tauri 只承担窗口、托盘、系统集成、进程编排及确需原生权限的适配。
- 需要桌面联调时在 `yunfeng/desktop/` 运行 `pnpm tauri dev`。Vite 负责前端 HMR，Tauri 监视 Rust 代码。热重载后核对原生进程数，避免多开。
- Rust 变更会触发重新编译和应用重启。不得依赖进程内状态继续存在。后端重启后恢复 IPC 调用、订阅和必要状态。详见[热加载规范](../../docs/development/hot-reload.md)。

## 原生约束

- 自行封装无边框标题栏，支持拖拽、双击最大化或还原、最小化、最大化或还原、关闭。窗口控制按钮支持键盘访问，并位于拖拽区外。
- `main.rs`、`lib.rs` 与 command 保持精简，领域逻辑不依赖 Tauri。可失败操作返回 `Result`，生产路径禁止随意使用 `unwrap`、`expect` 或 `panic!`。
- 阻塞任务与异步执行器隔离，禁止跨 `await` 持锁。capabilities、permissions、文件访问和外部命令遵循最小权限与输入校验。
- 涉及 Rust 代码时，提交前在对应 crate 执行项目支持的 `cargo fmt --check`、`cargo clippy` 和 `cargo test`。详见 [Rust 规范](../../docs/development/rust.md)。
