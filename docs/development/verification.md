# 验证规范

## 1. 适用范围

运行行为、接口、构建、依赖、配置、数据格式和界面变更都要验证。仅修改文档、注释或排版时，检查差异、链接和示例即可。

## 2. 验证原则

- 开工时选定能核对预期结果的最小验证，优先复用原入口和已有测试。修复问题时先用相同步骤复现，再验证修复结果。
- 日常开发先跑受影响的测试文件或测试用例。失败后先修首个明确问题，只重跑受影响的检查。独立的静态检查、测试和审阅可以并行。
- 当改动跨模块或触及公共契约、持久化与迁移、权限、恢复、依赖或打包时，扩大到受影响调用方和关键路径。验证命令按本次影响面选择。
- 测试核对用户可见结果与公共契约。现有测试已覆盖同一行为时直接复用。校验逻辑同时覆盖合法和非法输入。重构沿用相同输入确认外部行为一致。

## 3. 页面验证

- React 展示与交互改动优先复用当前工作树的 Vite 或 WebView，在 Codex 内置浏览器实际操作并保留截图。截图记录关键状态，交互要验证触发后结果。
- 涉及 HTTP 或 SSE 时保留真实连接的验证，检查资源加载、请求结果和状态更新。涉及 Tauri IPC、原生窗口、系统权限或进程重启恢复时，补做对应的原生验收。
- 单元与组件测试沿用 Vitest、React Testing Library、`@testing-library/user-event`、`@testing-library/jest-dom` 和 jsdom，Tauri IPC 用 `vi.mock` 隔离。浏览器验证使用 Codex 内置浏览器。
- 当前环境无法完成某项验证时，记录限制、可复现步骤与预期结果。

## 4. 自动化验证命令

从仓库根目录运行下列 pnpm 命令。把尖括号里的名称替换为实际文件或过滤词。

| 改动范围 | 定向验证 |
| --- | --- |
| 文档 | `pnpm check:docs`、`git diff --check`。修改文档链接检查器时加 `pnpm test:docs`。 |
| 桌面 React / TypeScript | `pnpm --filter yunfeng-web exec tsc --noEmit`。组件行为使用 `pnpm --filter yunfeng-web exec vitest run --environment jsdom tests/<文件>.test.tsx`。 |
| 桌面 Node 逻辑 | `pnpm --filter yunfeng-web exec node --experimental-strip-types --test tests/<文件>.test.ts`。整个 Node 测试集使用 `pnpm --filter yunfeng-web test`，覆盖桌面 `tests/*.test.ts`。 |
| 共享 UI | `pnpm --filter @yunfeng/ui check`、`pnpm --filter @yunfeng/ui exec vitest run <测试文件>`，随后核对受影响的客户端入口。 |
| Server | `pnpm --filter yunfeng-server exec tsx --test test/<文件>.test.ts`。涉及公共行为或跨模块时运行 `pnpm --filter yunfeng-server test`。 |
| Gateway | `pnpm --filter yunfeng-gateway exec tsx --test test/<文件>.test.ts`。涉及公共行为或跨模块时运行 `pnpm --filter yunfeng-gateway test`。 |
| 移动前端 | `pnpm --dir app/mobile exec vitest run <测试文件>`。涉及多个流程时运行 `pnpm --dir app/mobile test`。 |
| Rust / Tauri | 从受影响的 `Cargo.toml` 所在目录运行 `cargo fmt --check`，按 crate 支持的 feature 执行 `cargo clippy` 和 `cargo test <过滤词>`。 |
| 构建或打包 | 选择受影响模块的构建命令。桌面 Web 产物使用 `pnpm --filter yunfeng-web build`，原生开发入口见[前后端热加载规范](hot-reload.md)。 |

## 5. 验证记录与最终汇报

汇报实际执行的命令或操作、结果和证据。说明失败、无法执行的检查和未覆盖的路径。浏览器截图随界面交付附上。
