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
cargo build --locked --manifest-path hardware-service/Cargo.toml --bins --examples
cargo build --locked --manifest-path team-service/Cargo.toml --features node --bin yunfeng-team-node
node --test tests/station.test.mjs
```

使用带可信电脑扩展的团队节点时，在当前测试进程设置 `YUNFENG_TEST_STATION_TLS=1` 可追加双节点回环配对测试。该测试只连接本机临时站点，不能替代双机实验。可通过 `YUNFENG_TEST_TEAM_BIN` 指定隔离构建的团队节点绝对路径，检查旧节点兼容性。

Windows 串口任务测试用 `uart_fixture` 替换真实外设，经过独立 CLI、设备站 Server、Rust 进程和普通任务 Server 读取。`hardware-server.mjs` 为测试提供临时任务目录。验证的是协议和任务隔离。

串口证据和任务问答运行 `node --test tests/station-evidence.test.mjs tests/hardware-diagnosis.test.mjs`。Windows 下使用支持所有者核验的团队节点运行 `node --test tests/station-delegation.test.mjs`。旧节点不具备签发条件。

带直接信任扩展时设置 `YUNFENG_TEST_STATION_TLS=1` 并运行 `node --test tests/station-remote.test.mjs`。测试在两个回环节点上完成成员同步、委托、设备操作查询、撤销配对和重新配对隔离。

三节点定向文件、双节点任务读取与离线撤权也在 station-remote 中。单个用例内各站点共用模拟设备的锁目录，独立用例间隔离。组合运行可用 `node --test --test-concurrency=1 tests/station*.test.mjs tests/hardware*.test.mjs`。

## Windows 综合回归

完成上方四个构建步骤后，使用独立的临时目录。以下命令仅为当前 PowerShell 进程设置环境，建议单独打开终端。Server 的提交测试会检查仓库路径，临时目录请避开 target 等构建产物目录。

```powershell
$env:TEMP = Join-Path (Get-Location).Drive.Root 'yunfeng-test-cases'
[void][IO.Directory]::CreateDirectory($env:TEMP)
$env:TMP = $env:TEMP
$env:YUNFENG_TEST_STATION_TLS = '1'
node --test --test-concurrency=3 tests/hardware*.test.mjs tests/station*.test.mjs
pnpm --dir server exec tsx --test --test-concurrency=2 test/*.test.ts
pnpm --dir gateway test
pnpm --dir team-service/sdk test
pnpm --dir app/desktop exec vitest run --environment jsdom tests/program-tasks.test.tsx tests/embedded.test.tsx tests/bio.test.tsx tests/can-console.test.tsx
```

单独复测同一任务的综合迭代，运行 `node --test --test-name-pattern=同一任务完成 tests/station-flash.test.mjs`。检查阶段均执行且未跳过。测试使用真实的站点进程、配对、定向通信、构建和任务存储。模型使用回环协议替身，串口和 CAN 使用 uart_fixture，目标探测与写入使用 tool_fixture。任务 Server 退出再打开后，从诊断引用核对原串口批次和交接号，从烧录回执核对构建号、摘要及启动判定，按人工标记的构建号找回复核帧。标记只用于检索，不能证明硬件因果关系。
