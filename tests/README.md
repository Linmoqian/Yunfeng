# 跨栈测试

从仓库根目录运行。先安装工作区依赖，使用 Node 24，测试在临时数据目录启动独立 Server。

```powershell
cargo build --locked --manifest-path hardware-service/Cargo.toml
node --test tests/hardware.test.mjs
```

如覆盖 Cargo 的构建位置，两条命令应使用相同的绝对路径 `CARGO_TARGET_DIR`。测试使用真实子进程和回环 HTTP，无需连接板卡。

无窗口设备站测试需要先按 [CLI 说明](../app/cli/README.md)安装独立依赖。下列命令在仓库根目录执行，两个 Rust 二进制使用各自 crate 的默认 target 目录。

```powershell
pnpm --dir app/cli build
pnpm --dir server build
cargo build --locked --manifest-path hardware-service/Cargo.toml
cargo build --locked --manifest-path team-service/Cargo.toml --features node --bin yunfeng-team-node
node --test tests/station.test.mjs
```
