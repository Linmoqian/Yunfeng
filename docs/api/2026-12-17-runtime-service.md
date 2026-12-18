# 用户级后台服务与桌面管理

## 接口元信息

| 项目 | 内容 |
| --- | --- |
| 接口标识 | 桌面程序 `--user-service`、Tauri `service_proof`、`server_status`、`start_server`、`stop_server`、Server `--user-service`、`GET /api/runtime/service`、`POST /api/runtime/service/stop`、`GET /api/health` |
| 用途 | 按当前本机用户启动、复用、检查、停止独立服务，核对监听方身份 |
| 调用方 | 本机桌面管理程序、受信桌面主窗口和显式启用用户服务模式的 Gateway |
| 提供与维护 | 云枫桌面薄壳、云枫 Server |
| 环境与 Base URL | 用户级进程，固定回环 `http://127.0.0.1:<实际端口>`。不支持远程监听、设备站或重定向 |
| 认证与格式 | 每进程两把独立随机密钥，HMAC-SHA256 逐请求认证。HTTP 与 CLI 输出为 UTF-8 JSON，既有 SSE 仍为 `text/event-stream` |
| 稳定性 | 应用 `0.1.0`，实验性，凭据格式版本 1 |

## 请求

| 字段 | 位置 | 类型 | 必填 | 默认值 | 约束 | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| `--user-service` | 桌面命令 | 动作 | 是 | 无 | `start`、`status`、`stop`、`autostart` | 不打开窗口。普通桌面启动不指定该参数 |
| `autostart` 子命令 | 桌面命令 | 动作 | 仅自启操作 | 无 | `status`、`enable`、`disable` | 只管理当前用户标记，不启动或停止当前服务 |
| `method` | `service_proof` 的 IPC 参数 | string | 是 | 无 | `GET`、`POST`、`PUT`、`PATCH`、`DELETE` | 对应实际业务请求方法 |
| `path` | 同上 | string | 是 | 无 | 以 `/api/` 起始，可附原样查询串 | 路径段限 ASCII 字母数字和 `_.:-~`，拒绝空段、点段、片段、变相分隔符和管理路径 |
| `body` | 同上 | string | 是 | 无 | UTF-8 编码最多 16 MiB | 空正文传空串，不编码二进制 |
| `--user-service` | Server 参数 | 独立开关 | 是 | 关闭 | 不能与 `--station-home` 并用 | 保护所有请求，包含健康检查、旧地址、HTTP 和 SSE |
| `YUNFENG_RUNTIME_HOME` | 进程环境 | string | 否 | 当前用户目录 | 使用独立绝对目录 | 自定义时桌面存储和主窗口缓存位于 `.lin/desktop` |
| `YUNFENG_DESKTOP_DEV_PORT` | 桌面和 Server 进程环境 | 整数 | 否 | 5173 | 1 至 65535 | 开发时仅允许 `http://localhost:<端口>`，两端配置须一致 |
| `YUNFENG_DATA_DIR` | 进程环境 | string | 否 | 运行时用户目录下的 `.lin` | 使用独立绝对目录 | 桌面、Server 和 Gateway 须指向同一受控目录 |
| `YUNFENG_SERVER_PORT` | 桌面进程环境 | 整数 | 否 | 8000 | 0 至 65535 | 0 表示自动选择空闲端口 |
| `X-Yunfeng-Service` | 请求头 | string | 是 | 无 | 下文定义的单次证明 | 业务和管理请求使用不同的密钥。不能改用 Cookie 或查询参数 |
| `Origin` | 请求头 | string | 浏览器设置 | 无 | 固定主窗口来源 | 管理接口仅限本机进程，拒绝浏览器 |

状态、停服和健康请求均不需要业务参数或正文。桌面 `server_status`、`start_server` 和 `stop_server` 均无页面入参。业务路径与原接口一致。命令使用当前进程的本机数据目录，不接收网络地址或任意进程 PID。

## 响应

| 场景 | 类型或状态 | 字段与含义 |
| --- | --- | --- |
| 服务运行中 | 命令退出码 0 或 HTTP 200 | `running: true`、`pid`、`port`、`capabilities`。PID 为正整数，端口为 1 至 65535 的整数 |
| 未运行或命令停服完成 | 命令退出码 0 | 仅 `running: false`。原服务描述已撤销，或操作系统已确认原 PID 退出 |
| 自启状态 | 命令退出码 0 | `enabled` 为布尔值，`scope` 为 `user` 或 `isolated`。隔离环境始终返回关闭，不读取宿主登录设置 |
| 主窗口业务证明 | IPC 成功 | 只返回 `port` 和供该请求使用一次的 `proof`。普通桌面未启用独立服务时返回 `null` |
| 桌面状态、启动 | IPC 成功 | `running` 为布尔值，`port` 为端口或 `null`，`info` 为 `user-service`、`service_unverified` 或 `null`。旧模式保留原有结果 |
| 桌面停服 | IPC 成功 | 无业务返回值。附着独立服务时会等到原服务停止 |
| 原生可用性 | `capabilities` 对象 | 独立进程的 `nativeWindow` 为 `unavailable`，`hardware` 为 `unknown`。设备状态另从设备入口核验 |
| 受理停服 | HTTP 202 | `stopping: true`。程序先完成响应，再清理 SSE 及业务资源。受理时尚不能断言已退出 |
| 管理响应证明 | `X-Yunfeng-Response` | 使用控制密钥对原请求证明、一个 LF 和响应正文原始字节做 HMAC-SHA256，返回小写十六进制 |
| 健康响应证明 | `X-Yunfeng-Identity` | 仅精确的 `GET /api/health`。使用业务密钥对原请求证明、进程 PID、实际监听端口三项用 LF 连接的文本做 HMAC-SHA256，返回小写十六进制。正文沿用健康接口 |

## 错误码

| 代码 | 含义与建议 |
| --- | --- |
| HTTP 401 `service_auth_required` | 请求未签名、密钥或内容不符、过期、重放或容量不足。重新核对服务及时间，不复用原证明 |
| HTTP 403 `service_origin` | 非受信来源、管理面浏览器访问或非法预检。不能经公共代理代签 |
| HTTP 404 `not_found` | 管理路径或方法不匹配，请按表中入口调用 |
| `service_window_denied`、`service_path_denied` | 受信主窗口、方法、路径或正文不符合要求。切勿将其他窗口、站点或管理请求代入 |
| `service_unavailable` | 已附着的服务不再可用。可显式启动后刷新，不降级为匿名访问 |
| `isolated_profile`、`autostart_conflict`、`autostart_unavailable` | 隔离环境拒绝修改，已有同名异内容登录项或系统不可用。保留原有设置 |
| `service_unverified` | 凭据格式、权限、端口、PID 或管理响应不可核验。不得向未知监听者发送业务请求或按 PID 强杀 |
| `entry_missing`、`io_detach_failed`、`launch_failed`、`launch_timeout` | 入口缺失、进程无法脱离前台、端口或目录冲突、启动超时。先查现有服务状态和安装环境 |
| `stop_failed`、`stop_timeout`、`invalid_action` | 停服尚未确认或管理动作无效。先查询现况，不盲目重发 |

命令失败为非零退出码并返回 `{"error":"<错误码>"}`。HTTP 错误返回 `{"error":{"code":"<错误码>"}}`。服务凭据、原始异常和用户路径不进入这些响应。

## 权限与安全

用户服务在取得目录独占权并绑定回环后，将 `user-service.json` 原子发布到受控数据目录。文件字段为数值 `version: 1`、`pid`、`port`，以及两个互相独立的 32 字节随机密钥 `clientKey` 和 `controlKey`，均编码为 64 个小写十六进制字符。POSIX 用 0600，Windows 在空文件写密钥前移除继承并仅授予当前用户 SID 权限。正常退出清理文件，强制退出可能保留旧文件，重启会更换密钥。该文件应与本机凭据同等保护，不能放入仓库、日志、URL、浏览器存储或前端返回值。

业务使用 `clientKey`，管理仅使用 `controlKey`。用十六进制解码得到原始密钥字节。请求头值由毫秒级 Unix 时间、32 个小写十六进制字符的单次随机数、64 个小写十六进制字符的 HMAC 结果组成，三项之间用英文句点连接。签名输入按以下顺序确定。

1. 将时间、随机数、大写 HTTP 方法、精确路径连同原始查询串用一个 LF 分隔。路径从 `/` 开始，不含协议、主机和片段。
2. 仅在正文非空时追加一个 LF 和实际发送的原始字节。不能重排查询项、重排 JSON 键或改变转义。
3. 计算 HMAC-SHA256。服务在读取正文前后都检查本机时间差不超过 30 秒。单进程最多保留 32768 个有效消费标记，成功消费的随机数在整个允许窗口内不能再次使用。正文上限为 16 MiB。

Tauri 的 `service_proof` 仅向受信 `main` 窗口开放。来源限 `tauri://localhost`、`http://tauri.localhost`、`https://tauri.localhost`，调试构建额外允许显式配置的本地开发来源。浏览器预检须申请 `X-Yunfeng-Service`，不为管理路径放行预检。主窗口向本机服务发送请求时省略凭据、禁止跟随重定向。SSE 每次重连重新签名，不改变业务游标。普通 Web 浏览器沿用原有请求方式。

Gateway 经[移动网关契约](gateway.md)完成移动身份与路由权限核对后，只能使用业务密钥。先核验健康挑战和本机进程身份，再向固定端口发送业务。核验失败不得回退到匿名请求，也不允许把管理接口或本机验证头转发给移动端。

## 行为约束

同一数据目录仅允许一个写者。显式启动后，桌面再打开时依据受控描述文件附着同一服务，窗口隐藏或桌面进程退出均不调用停服。此模式不会自动启动网关、移动后端和远程工具。托盘或桌面的显式停止 Server 和停止全部仍会停服。未启用时保留原桌面窗口管理子进程的行为。

登录启动默认关闭。仅 `autostart enable` 或 `autostart disable` 修改当前用户的登录项，分别采用 Windows 当前用户 Run 项、macOS LaunchAgents 或 Linux XDG Autostart。遇到同名异内容时拒绝覆盖或移除。设置了 `YUNFENG_RUNTIME_HOME`、`YUNFENG_DATA_DIR`、`YUNFENG_SERVER_ENTRY`、`YUNFENG_SERVICES_DIR`、`YUNFENG_AGENT_DIR` 或 `YUNFENG_SERVER_PORT` 任一非空覆盖项时视为隔离配置，禁止修改登录项。

在其他管理进程查询和重复启动时，先核验响应证明与 PID、端口，再复用原实例。启动等待上限 45 秒，单次控制连接和读写超时各 2 秒。原描述仍在且 PID 未确认退出时，连接被拒或超时返回 `service_unverified`。此时桌面状态的 `running: false` 配合 `info: "service_unverified"` 只表示当前无法核验，不能据此判断已停止。

命令收到签名有效的 HTTP 202 后，最多再等待 10 秒，每 100 毫秒检查一次原实例。清理阶段可以先关闭监听。只有原服务描述已撤销，或原 PID 已确认退出且描述未被替换时，才返回停服完成。期间读到不同实例或无效描述时返回 `service_unverified`，等待超时返回 `stop_timeout`。客户端不删除残留描述，也不会向接管端口的新实例重发停止命令。

服务清理失败时进程以非零状态退出并记录错误。独立管理命令只能确认旧服务已经退出或撤销描述，不能据此证明资源清理成功、外部作业终止或设备停止。启动和停服可按当前状态重复调用，原任务写入仍遵循各自幂等要求。关闭客户端和断开 SSE 不会取消任务。

## 调用示例

隔离夹具准备好后，在独立进程环境中设置 `YUNFENG_DATA_DIR`、`YUNFENG_RUNTIME_HOME` 与 `YUNFENG_AGENT_DIR`，只操作受控实例。

```powershell
yunfeng-desktop --user-service autostart status
yunfeng-desktop --user-service start
yunfeng-desktop --user-service status
yunfeng-desktop --user-service stop
```

未运行时的状态响应为 `{"running":false}`。隔离环境自启状态为 `{"enabled":false,"scope":"isolated"}`。

主窗口通过 Tauri 申请单次证明，参数示例如下。浏览器请求头使用返回的 `proof`，只发往返回端口对应的回环服务，页面不保存该值。

```json
{"method":"GET","path":"/api/tasks?limit=1","body":""}
```

## 兼容性与变更记录

2026-12-17 收紧独立服务停机确认，保留原有响应字段和错误码。尚未确认退出时，调用方应提示用户核对服务状态与原作业。

2026-12-17 新增显式用户服务模式。常规 Server 和独立设备站的请求方式不变。范围对应[架构设计 Q6、Q48、Q129](../design/2026-12-17-agent-runtime-spec.md)和[执行计划 OPS-01](../development/2026-12-17-agent-runtime-execution.md)。
