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

## 调用示例

```json
{"id":"op1","action":"hello","protocol":1}
```

```json
{"id":"op1","result":{"protocol":1,"version":"0.1.0","capabilities":[]}}
```

## 兼容性与变更记录

2026-12-15 新增本机状态与标准流握手。未配置硬件进程时既有 Server 功能继续可用。回归见[跨栈测试](../../tests/README.md)。
