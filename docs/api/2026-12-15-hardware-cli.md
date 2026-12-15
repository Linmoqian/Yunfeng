# 无窗口硬件站 CLI

## 接口元信息

云枫嵌入式工作台维护，0.1.0 开发版。设备端本机所有者通过 `yunfeng hardware` 调用。依赖 Node 24、已构建的本地 Server、团队节点和[原生硬件进程](2026-12-15-hardware-service.md)。[构建步骤](../../tests/README.md)提供仓库内运行方式。

## 调用与权限

在 Windows x64 使用当前用户独占且限制访问的专用目录，避免共享目录。安装为当前用户登记已有组件，无需管理员或桌面。仅从可信安装源指定程序。CLI 不安装驱动，不修改系统服务。安装摘要用于发现登记后单个入口文件的变动，不验证软件来源、依赖目录或数字签名。

除 help 外必须传 `--home` 绝对目录。标准输出为每行一个 JSON 对象，错误写入标准错误流，失败退出码为 1。以下动作均为本机管理入口。

| 动作 | 参数 | 结果与副作用 |
| --- | --- | --- |
| install | --server 指向编译后的 index.js，--node-bin 和 --hardware-bin 分别指定两个可执行文件，均为绝对路径 | installed 为 true。独占新建 installation.json，登记绝对路径和 SHA-256 |
| doctor | 无 | 返回 installed 和组件检查结果。verified、changed、unreadable 分别表示摘要相符、变更、不可读。仅对通过检查的硬件进程执行握手。工具未配置时显示 unconfigured |
| start | 无 | 前台运行，依次启动团队节点、Server 和硬件进程，全部就绪时输出 running 为 true。保持当前终端或由进程管理器托管 |
| status | 无 | 返回 running 和就绪时的 node.id、server.version、hardware 版本、协议与能力。仅在本机控制入口确认进程后显示运行中 |
| stop | 无 | 通过本地节点控制凭据请求关闭。stopping 表示已受理，待 start 退出后核对 status |
| uninstall | 无 | 停止后仅移除安装登记，保留团队、数据、审计和原软件，返回 installed 为 false |

## 示例

在仓库根目录执行。启动后从另一终端使用相同的 home 查询并停止。此例不发起设备操作。

```powershell
$station = Join-Path $env:LOCALAPPDATA 'Yunfeng\Station'
$cli = 'app/cli/packages/cli/dist/index.js'
node $cli hardware install --home $station --server (Resolve-Path 'server/dist/index.js') --node-bin (Resolve-Path 'team-service/target/debug/yunfeng-team-node.exe') --hardware-bin (Resolve-Path 'hardware-service/target/debug/yunfeng-hardware.exe')
node $cli hardware doctor --home $station
node $cli hardware start --home $station
```

```powershell
$station = Join-Path $env:LOCALAPPDATA 'Yunfeng\Station'
$cli = 'app/cli/packages/cli/dist/index.js'
node $cli hardware status --home $station
node $cli hardware stop --home $station
```

## 错误与恢复

- ALREADY_INSTALLED、STOP_REQUIRED 或 ALREADY_RUNNING 表示登记或运行状态冲突。核对状态，停止并卸载旧登记后再更新。
- COMPONENT_CHANGED 或 INVALID_INSTALLATION 表示入口校验失败。核对安装来源，不能通过覆盖摘要绕过检查。
- INVALID_HANDSHAKE、START_TIMEOUT、CHILD_EXIT 或 STATION_UNAVAILABLE 表示组件未就绪。先自检，核对程序和运行目录。
- INVALID_ARGUMENT、ABSOLUTE_HOME_REQUIRED、ABSOLUTE_PATH_REQUIRED 或 UNKNOWN_ACTION 表示参数有误。其他未分类故障使用 STATION_FAILED，错误不回显凭据。

## 兼容与变更

2026-12-15 增加设备站安装、自检、启停、查询和卸载。旧 CLI 交互入口继续使用。运行记录与控制凭据保存在本机，不能同步到团队或提交到仓库。当前未提供真实设备写入入口。
