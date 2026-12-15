# 云枫原生硬件服务

独立 Rust 进程，由本机 Server 按需托管。只使用私有管道，关闭输入后退出。当前实现见[标准流和状态接口](../docs/api/2026-12-15-hardware-service.md)。

在此目录运行 `cargo build --locked`、`cargo fmt --all --check`、`cargo clippy --locked --all-targets --all-features -- -D warnings` 和 `cargo test --locked --all-features`。构建目录由 Cargo 的 `CARGO_TARGET_DIR` 决定。运行[跨栈测试](../tests/README.md)时使用相同的绝对构建目录。

握手只证明进程能应答，未检测到的设备能力不会展示。

`lib.rs` 处理帧和租约，`uart.rs` 校验稳定身份，`windows_uart.rs` 访问 Windows 设备属性和串口。协议测试使用可控外设替身，Windows 枚举测试不会打开任何端口。

`capture.rs` 为每条已打开的串口维护增量 UTF-8 解码器和有界原始字节缓存。`cargo test --locked --test uart` 覆盖分段字符、无效字节、慢订阅、断开和释放。

flash.rs 负责参考板参数与阶段判定，programmer.rs 在独立私有进程中锁定工具、通道和镜像。运行 cargo test --locked --test flash 只使用工具替身和被替换工具的拒绝路径。
