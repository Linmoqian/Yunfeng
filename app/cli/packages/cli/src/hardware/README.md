# 无窗口设备端

[管理命令与权限](../../../../../../docs/api/2026-12-15-hardware-cli.md)由 command.ts 分派。installation.ts 处理安装登记和校验，start.ts 监管本机子进程，runtime.ts 查询运行状态。入口无需桌面或交互终端，运行目录须由本机所有者独占。

委托管理通过 delegate、delegations、revoke 操作。invoke 以本机所有者身份核对受托调用。需要已启用所有者核验的团队节点。

remote.ts 负责双向 TLS 委派的提交、按号查证与设备站转交。启动时自动订阅本机节点，退出时停止。callers 只列出可识别的成员，不意味着已签发授权。
