# Yunfeng 移动网关 HTTP/SSE 契约

## 接口元信息

| 项目 | 内容 |
| --- | --- |
| 接口标识 | `GET /health`、`GET /api/health`、`/api/tasks*`、`/api/sessions*`、`GET /api/models`（网关代理契约） |
| 用途 | 让局域网移动端安全地查看电脑中 Agent 的任务与对话，并向 Agent 发送命令 |
| 调用方 | mobile-app 移动端薄客户端 |
| 提供方 | yunfeng-gateway（桌面端网关服务） |
| 稳定性 | 实验性 |
| 引入版本 | gateway 0.1.0 |
| 维护方 | 桌面端服务模块 |

- 环境：桌面电脑与移动设备处于同一局域网。
- Base URL：`http://<电脑局域网IP>:8787`（端口可用 `--port` 覆盖）。
- Method / Path：网关自身提供 `GET /health`；其余路径按反向代理规则转发。
- 认证方式：`Authorization: Bearer <token>`，或 `X-Yunfeng-Token: <token>`；SSE 因 `EventSource` 限制允许 `?token=`。
- Content-Type：网关自身响应 `application/json`；代理路径的 Content-Type 与上游响应一致（REST 为 `application/json`，事件流为 `text/event-stream`）。

## 请求

### GET /health

健康检查，唯一无需认证的接口。

| 字段 | 位置 | 类型 | 必填 | 默认值 | 约束 | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| — | — | — | — | — | — | 无请求参数 |

### 代理路径

网关先验证移动凭据、方法、路径和操作，再剥离认证参数，转发到 `--upstream`。默认上游为 `http://127.0.0.1:8000`，不跟随重定向。

| 路径 | 方法 | 用途 |
| --- | --- | --- |
| `/api/health` | GET | 使用移动凭据读取电脑端的当前服务代次 |
| `/api/tasks` | GET | 任务列表，支持上游 `q/project/status/archived/cursor/limit` 查询参数 |
| `/api/tasks` | POST | 创建普通会话，仅可含 `cwd/message/model` |
| `/api/tasks/{taskId}` | GET/PATCH | 读取/重命名任务 |
| `/api/tasks/{taskId}/conversation` | GET | 读取任务对话，支持 `deferMedia/deferThinking/leafId` 查询参数 |
| `/api/tasks/{taskId}/commands` | POST | 支持 `prompt`、`steer`、`followUp`、`retry`、`abort`、`setModel`、`complete`、`reopen`、`archive`、`getQueue`，禁止 `jobReview` |
| `/api/tasks/{taskId}/events` | GET | 任务事件流（SSE），支持 `afterSeq` 与 `Last-Event-ID` 断线重连 |
| `/api/tasks/events` | GET | 全局任务摘要事件流（SSE） |
| `/api/tasks/{taskId}/interventions` | GET | 查看审批 |
| `/api/tasks/{taskId}/interventions/{requestId}` | POST | 对一个有效请求提交审批 |
| `/api/sessions/{sessionId}` | GET | 历史会话信息与对话正文 |
| `/api/sessions/{sessionId}/context` | GET | 会话上下文（消息） |
| `/api/models` | GET | 读取项目允许的模型目录 |

### 移动认证与写入身份

| 字段 | 位置 | 类型 | 必填 | 默认值 | 约束 | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| `Authorization` | header | string | 否 | — | `Bearer <token>` | 与 `X-Yunfeng-Token` 二选一 |
| `X-Yunfeng-Token` | header | string | 否 | — | 非空字符串 | 与 Authorization 二选一 |
| `token` | query | string | 否 | — | 非空字符串 | 仅建议 SSE 使用；网关会剥离，不转发给上游 |

请求体上限 10 MiB，超过返回 `413`。重命名、任务命令及审批复用原请求体，允许新增以下字段。

| 字段 | 位置 | 类型 | 必填 | 默认值 | 约束 | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| `expectedGeneration` | body | integer | 否 | 旧调用不传 | 大于零 | 最近读取的电脑端服务代次，过期需重新核对 |
| `idempotencyKey` | body | string | 否 | 旧调用不传 | 同次请求固定 | 新版客户端每次主动操作生成独立标识，重复提交读取原回执 |

### 连接用户级后台服务

启动 Gateway 时可加独立开关 `--user-service`，默认关闭。启用后 `--upstream` 必须是 `http://127.0.0.1:<端口>`，不可带子路径，严禁与 `--allow-all` 合用。进程从 `YUNFENG_DATA_DIR` 指定的本机绝对目录读取当前用户服务描述文件。未指定时使用 `YUNFENG_RUNTIME_HOME` 或当前用户主目录下的 `.lin`。移动请求不能指定该目录。

## 响应

### GET /health

| 字段 | 类型 | 必定返回 | 约束 | 说明 |
| --- | --- | --- | --- | --- |
| `ok` | boolean | 是 | `true` | 网关存活 |
| `service` | string | 是 | `yunfeng-gateway` | 服务标识 |
| `version` | string | 是 | 语义化版本 | 网关版本 |
| `auth.required` | boolean | 是 | `true` | 是否要求 token |
| `auth.header` | string | 是 | 认证头格式说明 | 展示用途 |
| `upstream.url` | string | 是 | http/https URL | 上游地址 |
| `upstream.reachable` | boolean | 是 | — | 普通模式缓存 5 秒，独立用户服务每次核对 |
| `allowedPaths` | string[] | 是 | 路径模式 | 当前开放的代理路径 |

### 代理路径

网关保留业务状态码，任务、历史正文和事件只返回公开内容。以下字段支持新版客户端。

| 字段 | 类型 | 必定返回 | 约束 | 说明 |
| --- | --- | --- | --- | --- |
| `runtimeGeneration` | integer | 新版电脑端健康响应 | 大于零 | 与当前进程绑定，重启后重新取得 |
| `task.runtime` | object | 否 | `schemaVersion=1` | 保留业务、任务关联身份、实际和期望状态、代次与版本 |
| `task.summary` | object | 有运行信息时 | 按来源选择 | 当前触发来源、轮次、阶段、节点、计划版本或派工状态 |
| `task.summary.activities` | object[] | 有摘要时 | 最近五项 | 活动身份、尝试、种类、状态、起止时间和回执引用 |
| `task.summary.receipts` | object[] | 有摘要时 | 最近五项 | 团队回执的标识、操作、时间和迟到标记 |
| `task.lastEventSeq` | integer | 任务快照 | 非负 | 订阅事件时传入 `afterSeq` |

网关还会设置以下请求头和响应头。

| 字段 | 位置 | 类型 | 必定返回 | 说明 |
| --- | --- | --- | --- | --- |
| `Access-Control-Allow-Origin` | header | string | 是 | `*` 或 `--cors-origin` 配置值 |
| `Access-Control-Allow-Headers` | header | string | 是 | 允许 Authorization、Content-Type、X-Yunfeng-Token、Last-Event-ID、Accept |
| `X-Forwarded-For` | 上游请求 header | string | 是 | 移动端来源 IP，供上游日志使用 |

SSE 保留 `text/event-stream` 格式、事件顺序、序号和心跳。网关移除模型私有推理与签名，将 `thinking_delta` 替换为只含 `type=runtime_cursor`、`taskId`、`seq` 的事件。正文不附带工作流执行配置、授权材料或其他任务的记忆。

## 错误码

| 代码 | HTTP 状态 | 含义 | 可重试 | 处理建议 |
| --- | --- | --- | --- | --- |
| `unauthorized` | 401 | token 缺失或错误 | 否 | 使用 `YF_GATEWAY_READY` 行中的 token |
| `not_found` | 404 | 路径未开放 | 否 | 核对路径与权限，需本机确认的操作回电脑处理 |
| `body_too_large` | 413 | 请求体超过 10 MiB | 否 | 缩小请求体 |
| `upstream_unreachable` | 502 | 桌面端 Agent 服务不可达 | 是 | 先核对电脑服务，恢复后重新读取，禁止自动重投写入 |
| `gateway_error` | 500 | 网关内部错误 | 否 | 查看网关日志并反馈 |

## 权限与安全

- `/health` 公开；其余路径必须认证。认证失败一律返回 401，不区分“路径不存在”。
- 持有移动凭据即可执行本表开放的操作。凭据只用于当前设备与网关，不写入仓库或业务日志。
- 默认白名单见请求表。调试开关 `--allow-all` 只额外开放 `GET /api/files/*`，仍由电脑端检查目录权限。
- 网关始终拒绝硬件、运行时管理、Git、原始模型配置、项目授权和直接派工入口。移动凭据、任务审批和团队成员身份不能代替设备站委托。
- 用户服务模式遵循[本机签名及健康响应证明](2026-12-17-runtime-service.md)。网关先验证移动权限，再读取当前进程的业务身份。首次连接及身份更换时，先向固定端口发送不含业务信息的健康挑战，核对 PID、端口和响应证明后，才按实际路径、查询串与正文原始字节签署请求。不会使用控制密钥或回退至匿名转发。
- 两个方向都剥离 Cookie、移动凭据与本机验证头。浏览器来源交由电脑端继续校验，网关不会伪造桌面来源。进程失效、端口不匹配或服务身份无法核验时，返回 `502 upstream_unreachable`。端口变更后需使用新端口重新启动网关。
- 网关剥离认证 query 后才转发上游，避免 token 进入上游日志。
- CORS 默认 `*`；依赖 token 而不是浏览器同源策略作为安全边界。

## 行为约束

- 任务写入由电脑端作幂等判断。收到 `202`、代次冲突或响应未知时，先核对任务快照，移动端不自动补发。
- REST 请求无整体超时；命令类请求由上游 Agent 运行时长决定，客户端可用 Abort 取消。
- 详情打开和重连时，客户端先读取受认证的健康信息、同一任务快照、对话和审批，再从 `lastEventSeq` 之后接收增量。事件身份、序号或代次异常时重新同步。旧订阅仍支持 `Last-Event-ID`。
- `/health` 上游探测失败时报告不可达。后续请求仍须执行完整鉴权。
- 同一网关进程建议只服务一个移动端设备；多设备并发共用同一 Agent 服务的能力边界由上游决定。

## 调用示例

```bash
# 健康检查
curl http://192.168.1.10:8787/health

# 任务列表
curl -H "Authorization: Bearer <token>" http://192.168.1.10:8787/api/tasks

# 向 Agent 发送消息
curl -X POST http://192.168.1.10:8787/api/tasks/<taskId>/commands \
  -H "Authorization: Bearer <token>" -H "Content-Type: application/json" \
  -d '{"type":"prompt","message":"请继续"}'

# 订阅事件流
curl -N "http://192.168.1.10:8787/api/tasks/<taskId>/events?token=<token>"
```

## 兼容性与变更记录

- 2026-12-17 新增可选的 `--user-service` 模式，受信本机身份只用于上游。普通移动端继续使用网关凭据。

- 2026-12-17 增加运行摘要、服务代次、任务写入标识和快照恢复。同步收紧代理范围，撤下原先可访问的原始模型配置及通配管理路径。
- `0.1.0`（实验性）：首个版本。代理路径白名单与日志格式可能随移动端联调调整；未声明兼容性保证。
- 兼容变更：新增可选代理路径、新增日志字段、新增可选响应字段。
- 不兼容变更：收紧默认白名单、变更 token 校验方式或删除代理路径前，需同步移动端接入代码。
