# Agent Runtime 检查点投递

## 接口元信息

| 项目 | 内容 |
| --- | --- |
| 接口标识 | `GET /api/runtime/tasks/:id/deliveries` 和 `POST /api/runtime/tasks/:id/deliveries` |
| 用途 | 按消费者读取检查点、确认处理结果或重投死信 |
| 调用方 | 受信任的本机进度消费者、运维工具 |
| 提供方与维护方 | Yunfeng Server 的任务和运行时存储模块 |
| 接口类型与环境 | HTTP API，普通本机 Server，`http://127.0.0.1:<已绑定端口>` |
| 稳定性与引入版本 | 实验性，应用 `0.1.0` |
| 认证与格式 | 沿用本机进程边界及浏览器来源检查。GET 无正文，POST 请求和响应均用 UTF-8 `application/json` |

## 请求

| 字段 | 位置 | 类型 | 必填 | 默认值 | 约束 | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | 已登记运行时的任务 ID，按 URL 路径段编码 | 从任务创建或查询响应取得 |
| `Origin` | header | string | 否 | — | 本机前端来源 | 浏览器自动设置，命令行可省略 |
| `action` | body | string | POST 必填 | — | `subscribe`、`claim`、`ack`、`fail`、`replay` | 订阅、领取、确认、报告失败、人工重投 |
| `consumer` | body | string | POST 必填 | — | 1 至 64 个英文字母、数字、下划线或连字符，区分大小写 | 任务内稳定的订阅名 |
| `eventId` | body | string | 确认、失败、重投时必填 | — | 小写 UUID | 目标检查点的 `event.id` |
| `claimId` | body | string | 确认、失败时必填 | — | 小写 UUID | 本次领取返回的临时凭据 |
| `cycle` | body | number | 重投时必填 | — | 正安全整数 | 死信当前轮次，防止迟到重投再次生效 |

无查询参数、Cookie、额外幂等键或自定义过滤条件。GET 返回当前任务的全部订阅。

## 响应

成功返回 HTTP 200。GET 结果含 `taskId` 和 `subscriptions`，分别为任务 ID 字符串与按消费者名升序排列的数组。数组最多 32 项，无分页。下表为数组单项及 POST 的直接响应字段。

| 字段 | 类型 | 必定返回 | 约束 | 说明 |
| --- | --- | --- | --- | --- |
| `consumer` | string | 是 | 同请求 | 所属消费者 |
| `acknowledgedThrough` | number | 是 | 非负整数，初始 0 | 此消费者已确认的最后一个任务事件序号 |
| `status` | string | 是 | `idle`、`pending`、`processing`、`deferred`、`dead` | 已追平、待领取、处理中、退避中、死信 |
| `eventId` | string | 否 | UUID | 队首检查点 ID，已追平时省略 |
| `attempt` | number | 是 | 0 至 3 | 当前轮次已发出的领取次数 |
| `cycle` | number | 是 | 从 1 开始 | 人工重投增加一轮，成功确认后重置 |
| `leaseUntil` | number | 否 | Unix 毫秒 | 在途领取截止时间 |
| `retryAt` | number | 否 | Unix 毫秒 | 退避结束时间 |
| `reason` | string | 否 | `consumer_failed`、`lease_expired` | 上次处理失败或领取失效，进程换代也会使领取失效 |
| `duplicate` | boolean | 否 | 仅为 `true` | 本次请求重复了最近一次成功确认 |
| `claimId` | string | 否 | UUID | 仅实际领到事件的 POST 响应含此项 |
| `event` | object | 否 | 仅随 `claimId` 返回 | 下表的公开进展 |

| 字段 | 类型 | 必定返回 | 约束 | 说明 |
| --- | --- | --- | --- | --- |
| `event.id`、`event.taskId` | string | 是 | 原事件与所属任务 ID | 与任务 SSE 一致 |
| `event.seq` | number | 是 | 正整数 | 含其他事件的任务全序号，检查点之间可有间隔 |
| `event.occurredAt` | string | 是 | ISO 8601 时间 | 原检查点记录时间 |
| `event.type` | string | 是 | `runtime_checkpoint` | 仅投递已提交的检查点 |
| `event.source`、`event.target` | string | 是 | 来源为 `development`、`personal`、`research` 或 `team` | 业务来源与当前消费者名 |
| `event.agentId`、`event.goalId`、`event.workflowId`、`event.runId` | string | 是 | 原检查点身份 | 分别对应主体、目标、编排、运行 |
| `event.correlationId`、`event.rootEventId` | string | 是 | 编排 ID、该任务首个检查点 ID | 关联本任务的检查点链 |
| `event.causeEventId` | string 或 null | 是 | 前一检查点 ID，首条为 null | 只表达检查点之间的前序关系，不推断外部业务动因 |
| `event.hop` | number | 是 | `0` | 本地直接投递，无转发 |
| `event.version`、`event.generation` | number | 是 | 正整数 | 原任务版本与写入服务代次，重投保留原值 |
| `event.desired` | string | 是 | `active`、`paused`、`stopped` | 当时的期望状态 |
| `event.actual` | string | 是 | `running`、`waiting`、`approval`、`paused`、`completed`、`failed`、`archived`、`reconciling` | 当时的实际进度 |

## 错误码

业务拒绝返回 `error.code` 和 `error.message` 两个字符串及布尔值 `error.retryable=false`。来源、路由或解析错误沿用原 HTTP 错误格式。

| 代码 | 含义 | 可重试 | 处理建议 |
| --- | --- | --- | --- |
| 400 `invalid_delivery` | 无效命令、订阅名、轮次或凭据格式 | 否 | 修正请求字段 |
| 403 | 浏览器来源越界 | 否 | 使用受信任的本机前端 |
| 404 `runtime_not_found` | 任务不存在或尚未登记运行时 | 否 | 核对任务和存储版本 |
| 404 `consumer_not_found` | 订阅不存在 | 否 | 先订阅相同任务 |
| 409 `stale_delivery` | 过期、错序、跨消费者、轮次不符或当前不可重投 | 否 | 重新查询，保留原处理结果供去重 |
| 429 `consumer_limit` | 已有 32 个订阅 | 否 | 核对是否应复用原订阅 |
| 500 | 服务或存储异常 | 修复后 | 修复后先查询进度，再决定是否重试一次 |

## 权限与安全

浏览器限 HTTP、HTTPS 或 Tauri 的 `localhost`、`127.0.0.1`、`[::1]`、`tauri.localhost` 来源。命令行可省略来源。订阅名不证明用户或团队身份，此入口仅供受信任的本机调用方使用。

领取凭据只保留到回执处理完成，客户端禁止记录或展示。GET 与重复领取都不返回凭据。投递只读取上表字段，排除任务正文、模型与工具输出、会话路径及审批内容。投递操作不会调用模型、唤醒任务或形成新的业务事件。

## 行为约束

1. 首次订阅从最早保留的检查点开始。再次订阅保留原位置。申请第 33 个不同名称会被拒绝，原有订阅继续工作。本版不提供删除订阅或跳过死信操作。
2. 消费者主动领取，每次最多一条。同一订阅并发领取时只有一个调用方获得凭据。不同订阅互不影响。忙时新进度留在任务事件中，按原序号逐条读取。
3. 领取有效期为 30 秒。租约过期或服务换代后旧凭据失效。未确认事件可重新领取，事件 ID 不变。取消请求不会撤回已提交的领取，断连后先 GET 核对。
4. 按至少一次投递设计。消费者应以任务、订阅名和事件 ID 对处理结果去重，再发送 `ack`。最近一次成功确认可以原样重复，其他旧回执返回冲突。重复失败回执不重复计数。外部副作用仍需接收方保证幂等。
5. 每轮最多领取三次。主动 `fail` 后前两次分别退避 500 毫秒和 1 秒，按 `retryAt` 再领取。第三次失败或第三份凭据失效后保留死信。核对原因后按原事件 ID 及当前轮次 `replay`，再重新领取。
6. GET 的处理状态随时可能变化，调用方应禁用缓存。无服务端长轮询。重启后确认位置、失败次数和轮次保留。

## 调用示例

选择一个已有运行时任务，将 `<任务ID>` 替换为其 ID。首次订阅的请求及成功响应示例如下。

```http
POST /api/runtime/tasks/<任务ID>/deliveries HTTP/1.1
Content-Type: application/json

{"action":"subscribe","consumer":"board"}
```

```json
{"consumer":"board","acknowledgedThrough":0,"status":"pending","attempt":0,"cycle":1,"eventId":"00000000-0000-4000-8000-000000000001"}
```

将 `action` 改为 `claim` 领取。完成处理后用实际返回的 `event.id` 与 `claimId` 发送 `ack`。过期回执返回 HTTP 409。

```json
{"error":{"code":"stale_delivery","message":"投递位置或凭据已变化，请刷新订阅状态","retryable":false}}
```

## 兼容性与变更记录

保留现有任务与 SSE 接口。旧任务不会因订阅而被自动迁移。调用方应忽略新增可选字段。暂无废弃计划。

| 日期 | 版本 | 变更类型 | 内容 | 迁移说明 |
| --- | --- | --- | --- | --- |
| 2026-12-17 | 0.1.0 | 兼容 | 新增本机检查点订阅、领取、确认及重投接口 | 无 |
