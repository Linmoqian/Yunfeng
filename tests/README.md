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
cargo build --locked --manifest-path hardware-service/Cargo.toml --example uart_fixture
cargo build --locked --manifest-path team-service/Cargo.toml --features node --bin yunfeng-team-node
node --test tests/station.test.mjs
```

使用带可信电脑扩展的团队节点时，在当前测试进程设置 `YUNFENG_TEST_STATION_TLS=1` 可追加双节点回环配对测试。该测试只连接本机临时站点，不能替代双机实验。可通过 `YUNFENG_TEST_TEAM_BIN` 指定隔离构建的团队节点绝对路径，检查旧节点兼容性。

Windows 串口任务测试用 `uart_fixture` 替换真实外设，经过独立 CLI、设备站 Server、Rust 进程和普通任务 Server 读取。`hardware-server.mjs` 为测试提供临时任务目录。验证的是协议和任务隔离。

串口证据和任务问答运行 `node --test tests/station-evidence.test.mjs tests/hardware-diagnosis.test.mjs`。Windows 下使用支持所有者核验的团队节点运行 `node --test tests/station-delegation.test.mjs`。旧节点不具备签发条件。

带直接信任扩展时设置 `YUNFENG_TEST_STATION_TLS=1` 并运行 `node --test tests/station-remote.test.mjs`。测试在两个回环节点上完成成员同步、委托、设备操作查询、撤销配对和重新配对隔离。

三节点定向文件和双节点任务读取也在 station-remote 中。各站点套件默认使用同一个模拟串口身份，原生跨进程锁会拒绝同时占用。组合运行请用 `node --test --test-concurrency=1 tests/station*.test.mjs tests/hardware*.test.mjs`。
