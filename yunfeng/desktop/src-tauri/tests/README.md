# 桌面服务进程验收

在本 crate 执行 `cargo test --test user_service`。测试使用临时用户目录、真实桌面管理命令和本机回环 Server。测试不会启用登录自启。启动服务需要项目已安装 Server 的 Node 依赖。
