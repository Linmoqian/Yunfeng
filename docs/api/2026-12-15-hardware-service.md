# 原生硬件服务和本机状态接口

## 接口元信息

| 项目 | 内容 |
| --- | --- |
| 接口标识 | `GET /api/hardware/status` 和 `yunfeng-hardware` 标准流协议 v1 |
| 用途 | 查询本机硬件进程版本与能力 |
| 调用方 | 云枫本机客户端调用 Server，只有托管 Server 写入子进程的 stdin |
| 提供方 | Server 与独立 Rust 进程 |
| 维护方 | 云枫嵌入式工作台 |
| 稳定性 | 实验性，0.1.0 开发版 |
| 环境与认证 | HTTP 回环服务，状态只读。Rust 进程无网络监听 |
| 格式 | HTTP 返回 application/json，私有流为 UTF-8 单行 JSON，以 LF 结束 |

## 请求和响应

Server 启动参数 `--hardware-bin` 接受受信安装位置的绝对可执行文件路径。HTTP GET 无参数，不接受客户端指定的程序位置。成功时 HTTP 200 返回下表中 result 的内容。

无窗口设备端以 `--port 0` 请求系统分配空闲的回环端口。监听就绪后，Server 在 stdout 的 `PI_SERVER_READY <port>` 中报告实际端口，固定端口启动沿用原有通知格式。

| 字段 | 位置 | 类型 | 必填 | 约束与含义 |
| --- | --- | --- | --- | --- |
| id | 标准流请求与回复 | string | 是 | 请求关联号，1–96 个 ASCII 字母、数字、点、短横线、下划线或冒号。无法识别请求时回复 null |
| action | 请求 | string | 是 | 首次握手使用 hello |
| protocol | 握手请求 | integer | 是 | 当前为 1 |
| result.protocol | 成功回复 | integer | 是 | 当前为 1 |
| result.version | 成功回复 | string | 是 | 程序版本 |
| result.capabilities | 成功回复 | string[] | 是 | 当前可用能力标识列表，可为空 |
| error | 失败回复 | string | 是 | 稳定错误码，HTTP 失败只返回此字段 |
| supported | 标准流版本不符回复 | integer | 版本不符时 | 支持的协议版本 |

### 资源占用命令

仅在成功握手后的私有标准流使用。HTTP 状态接口不接受这些命令。调用方为每次新操作分配唯一 id，释放沿用原号。

| action | 请求字段 | 成功 result | 副作用 |
| --- | --- | --- | --- |
| bind | bindings 数组，每项为 resource 别名和 physical 物理通道键，均沿用 id 字符集 | bound 为绑定数 | 每个进程接受一份完整绑定，1–128 项，别名唯一。失败不留下部分绑定 |
| reserve | resource、整数 ttlMs，1–300000 毫秒 | state 为 reserved | 按绑定的物理键独占，多个别名同锁。争用时不续期、不抢占 |
| release | resource | state 为 released | 仅占用者可释放。到期、释放或进程退出后可重新申请 |

物理键由设备端本机绑定提供，区分大小写。不同进程必须使用相同规范键和临时目录。锁文件位于系统临时目录的 yunfeng-hardware-locks，文件名取键的 SHA-256。文件保持为空，操作系统持有的锁决定占用状态。超时使用单调时钟，输入空闲也能释放。此处只仲裁预留，设备适配器仍须校验实机身份并独占打开通道。后续长操作必须等到底层句柄安全释放。

## 设备站管理接口

CLI 使用 `--station-home` 传入所有者独占的本机绝对目录。这一模式只允许健康检查和硬件接口，不启动插件或恢复工作流。普通 Server 保留既有行为。每次启动生成新的 station.token，管理调用只接受当前凭据，禁止通过命令行、浏览器、团队消息或网关传递。仅有节点身份或成员凭据不能访问管理入口。

### GET /api/hardware/delegations

无请求体。仅 CLI 调用。请求必须使用本机回环地址和实际端口，不能附带 Origin，Authorization 使用本机设备站 Bearer 凭据。只读查询由 Server 根据本机登记确定范围，不接受客户端指定目标。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| nodeId、memberId | string | 宿主和程序成员编号 |
| delegations | array | 按创建时间降序排列，最多 100 项。初始为空 |
| delegations[].id、taskId | string | 委托与所属任务 |
| delegations[].expiresAt、revokedAt | number 或 null | 到期与撤销时间，Unix 毫秒。未撤销时 revokedAt 为空 |
| delegations[].remaining | integer | 剩余可用次数，非负 |

HTTP 200 返回当前实例摘要，403 STATION_AUTH_REQUIRED 表示来源或凭据不符，503 STATION_UNAVAILABLE 表示尚未登记或无法读取。普通任务、文件或插件路径在专用站点返回 404。委托和操作记录使用本机 station.sqlite 数据库，卸载保留。此接口只读取授权，不执行操作。

## 权限与行为约束

本机 GET 检查 Host 和浏览器 Origin，允许本机开发页面、Tauri 本地页面及无 Origin 的本机调用。状态只返回版本与能力名，不发布设备身份。来源检查不能授予任何硬件操作权。HTTP 查询会按需启动一个进程，并发查询共用握手。未配置时不从 PATH 搜索。

标准流单帧含换行最多 64 KiB。握手等待上限 5 秒。进程退出后丢弃本轮状态，新查询重新握手。Server 关闭输入后原生进程退出，未完成的最后一行不会执行。现阶段没有设备写入或长操作。进程可用不等于设备就绪。

## 错误码与处理

| 入口 | 错误码 | 原因和恢复 |
| --- | --- | --- |
| HTTP 403 | LOCAL_ONLY | 检查回环地址与页面来源 |
| HTTP 503 | HARDWARE_NOT_CONFIGURED | 由安装者配置绝对路径并重启 Server |
| HTTP 503 | HARDWARE_UNAVAILABLE | 未安装、进程退出或通信异常。恢复后重新查询 |
| HTTP 503 | HARDWARE_TIMEOUT、INVALID_RESPONSE | 握手超时或返回不符合约定。核对程序版本 |
| 标准流或 HTTP 503 | PROTOCOL_MISMATCH | 升级到相同协议，重新握手 |
| 标准流 | HELLO_REQUIRED、UNSUPPORTED | 先握手再调用支持的命令 |
| 标准流 | INVALID_REQUEST、FRAME_TOO_LARGE | 修正字段、编码或长度。丢弃至当前行尾后可继续 |
| 标准流 | INVALID_BINDINGS、RESOURCE_UNKNOWN | 检查重复、未知或已经登记的绑定，禁止自动换目标 |
| 标准流 | RESOURCE_BUSY | next 为 wait_for_release。owner 为本进程占用操作号，其他进程占用时为 null |
| 标准流 | NOT_OWNER、LOCK_UNAVAILABLE | 非当前占用者或无法建立进程锁。核对原号或临时目录状态，不继续设备动作 |

## 调用示例

```json
{"id":"op1","action":"hello","protocol":1}
```

```json
{"id":"op1","result":{"protocol":1,"version":"0.1.0","capabilities":["resource.reserve","resource.release"]}}
```

```jsonl
{"id":"setup","action":"bind","bindings":[{"resource":"console","physical":"usb:fixture:1"},{"resource":"loader","physical":"usb:fixture:1"}]}
{"id":"capture","action":"reserve","resource":"console","ttlMs":5000}
{"id":"flash","action":"reserve","resource":"loader","ttlMs":5000}
{"id":"capture","action":"release","resource":"console"}
```

## 兼容性与变更记录

2026-12-15 新增本机状态与标准流握手，随后兼容追加资源绑定与占用动作。未配置硬件进程时既有 Server 功能继续可用。回归见[跨栈测试](../../tests/README.md)。
