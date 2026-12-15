# 跨栈测试

从仓库根目录运行。先安装工作区依赖，使用 Node 24，测试在临时数据目录启动独立 Server。

```powershell
cargo build --locked --manifest-path hardware-service/Cargo.toml
node --test tests/hardware.test.mjs
```

如覆盖 Cargo 的构建位置，两条命令应使用相同的绝对路径 `CARGO_TARGET_DIR`。测试使用真实子进程和回环 HTTP，无需连接板卡。
