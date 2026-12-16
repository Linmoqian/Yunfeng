# Yunfeng CLI

独立 pnpm workspace，`packages/` 包含 TUI、CLI、Agent、模型适配和协议。普通消息当前使用模拟回复，真实 Agent 接入仍需单独实施。

在本目录执行：

```sh
pnpm install
pnpm build
pnpm yunfeng
pnpm test
pnpm smoke
```

根目录 workspace 不安装此处依赖；沿用本目录的 `pnpm-workspace.yaml` 与锁文件。桌面与移动端入口见[客户端索引](../yunfeng/README.md)。

无窗口设备站使用 [yunfeng hardware](../docs/api/2026-12-15-hardware-cli.md)。构建后可直接运行 `node packages/cli/dist/index.js hardware help`。

仓库根目录也可执行 `pnpm yunfeng`。在本目录构建后，进入 `packages/cli` 并执行 `npm link --ignore-scripts` 可注册本机命令，使用 `yunfeng --help` 检查。
