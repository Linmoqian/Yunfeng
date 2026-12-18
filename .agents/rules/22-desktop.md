# 桌面薄壳与调试

Rust 生产路径新增 `unwrap`/`expect`/`panic!` 与格式/Clippy/测试由 `pnpm check:quality` 和 CI 自动拦截。

- 日常 UI 调试使用内置浏览器打开 Vite 并按[调试入口](../../yunfeng/desktop/scripts/dev/README.md)连接已有 Server 实例；视图交互在 TypeScript，业务状态、模型权限与任务逻辑在 Server，Rust/Tauri 只承担窗口、托盘、系统集成与必需的原生能力。
- 桌面联调热重载后核对原生进程数避免多开；Rust 重启不保留进程内状态，须恢复 IPC、订阅与必要状态（见[热加载规范](../../docs/development/hot-reload.md)）。
- 自封装无边框标题栏须支持拖拽、双击最大化/还原及最小化/最大化/关闭按钮；控制按钮须键盘可达且位于拖拽区外。
- 领域逻辑不依赖 Tauri，阻塞任务与异步执行器隔离，禁止跨 `await` 持锁；capabilities、权限、文件访问与外部命令遵循最小权限和输入校验。详见[桌面外壳](../../docs/development/desktop-shell.md)与[Rust 规范](../../docs/development/rust.md)。
