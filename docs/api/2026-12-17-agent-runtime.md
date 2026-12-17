# Agent Runtime 任务身份、检查点与恢复事件

## 接口元信息

| 项目 | 内容 |
| --- | --- |
| 接口标识 | `GET /api/health`、`POST /api/tasks`、`GET /api/tasks`、`GET /api/tasks/:id`、`PATCH /api/tasks/:id`、`POST /api/tasks/:id/commands`、`POST /api/tasks/:id/interventions/:requestId`、`GET /api/tasks/:id/events` |
| 用途 | 按原任务定位工作流、识别后台换代并补齐已确认的进度 |
| 调用方 | Web 工作台、桌面薄壳、受信调用程序和隔离验收工具 |
| 提供方与维护方 | Yunfeng Server 任务与运行时模块 |
| 稳定性与引入版本 | 应用 `0.1.0` 的增量字段，运行时模式版本 1，实验性 |
| 环境与 Base URL | 普通 Server 绑定的本机回环端口。独立设备站仅支持健康检查和设备路由 |

## 请求

原有创建、查询和命令字段沿用各业务契约。以 JSON 发送写请求。服务根据显式任务类型决定业务身份，客户端不得指定检查点、执行代次或运行结果。

| 字段 | 类型 | 必填与默认 | 约束与含义 |
| --- | --- | --- | --- |
| `id` | 路径字符串 | 任务详情、修改、命令和事件必填 | 使用创建时返回的原任务标识 |
| `mode` | 字符串 | 可选，默认开发 | `development` 或 `research`，个人固定流程使用原有 `workflow` 对象 |
| `agentId` | 字符串 | 可选，本机默认 `local` | 个人、开发、科研可选择当前项目[已登记主体](2026-12-17-runtime-profiles.md)，登记不授予团队权限 |
| `assignment` | 对象 | 可选，默认无 | 仅用于正式指派登记，见[团队指派契约](2026-12-17-team-assignment.md) |
| `expectedGeneration` | JSON 整数 | 改名、命令和审批可选，省略沿用旧请求 | 读取健康接口时的服务代次，跨进程写入应先取新值并重新核对 |
| `requestId` | 路径字符串 | 处理审批必填 | 只能使用该任务的待处理请求 |
| `idempotencyKey` | 字符串 | 改名、命令和审批可选 | 同任务内唯一。1 至 128 个英文字母、数字或 `_.:-` 字符。发起新意图使用新标识 |
| `afterSeq` | 非负安全整数 | 可选，默认当前最新序号 | 任务事件流游标。与 `Last-Event-ID` 取有效较大值，传 0 请求现有历史 |

## 响应

创建与单项查询返回 `task`，列表返回 `tasks`。原有 `task.id` 与 `task.sessionId` 不变。健康接口增加 `runtimeGeneration`，普通服务为本次取得的正整数代次，独立设备站为 0。旧任务可能没有 `runtime`。

| `task.runtime` 字段 | 类型 | 含义 |
| --- | --- | --- |
| `schemaVersion` | 整数 | 当前为 1 |
| `business` | 枚举 | `research`、`personal`、`development` 或 `team` |
| `agentId` | 非空字符串 | 任务主体，本机默认主体为 `local`，单独的指派对象记录受邀成员 |
| `goalId`、`workflowId`、`runId` | 各为非空字符串 | 目标、可恢复编排和本轮执行的独立标识 |
| `version` | 正整数 | 任务检查点版本。瞬时输出不推进该版本 |
| `generation` | 非负整数 | 最后一次写该检查点的服务代次，嵌入式调用为 0。可早于当前进程 |
| `desired` | 枚举 | `active`、`paused`、`stopped` |
| `actual` | 枚举 | `running`、`waiting`、`approval`、`paused`、`completed`、`failed`、`archived`、`reconciling` |

新任务写入带 `idempotencyKey` 时，首次响应附带 `activityId`。并发重复请求返回 202 和 `pending: true`，成功后重复请求返回 200 和 `ok: true`。两者都带原活动标识与 `duplicate: true`，业务详情按原任务重新查询。确认的是指令处理状态，实验是否达标仍看独立验收。

任务 SSE 沿用 `id`、`taskId`、`seq`、`occurredAt`、`type`、`data`。新增 `runtime_checkpoint` 事件，`data` 是对应版本的 `runtime`，不带项目内容。重连时的 `connected` 帧只说明游标，不能计为新业务结果。

个人固定流程的 `workflow.activities` 为可选活动数组。每项记录 `kind`、非敏感标识 `key`、逻辑身份 `activityId`、尝试身份 `attemptId`、从 1 起的 `attempt`、`status` 和 ISO 时间 `startedAt`。结束后可有 `completedAt` 和 `receipt` 引用。通知的回执指向同一任务中的消息。状态可为 `running`、`succeeded`、`failed`、`unknown`、`cancelled`。

## 错误码

| HTTP | 错误 | 处理 |
| --- | --- | --- |
| 400 | `bad_request` | 校正模式、目录或字段 |
| 403 | 跨站派工、修改、命令或审批被拒绝 | 通过已获准的本机入口发起 |
| 404 | `task_not_found` | 核对任务标识和当前服务 |
| 409 | `stale_generation` | 停止自动重送，刷新状态后重新决定 |
| 409 | `idempotency_conflict` | 相同标识已绑定其他请求正文、动作或审批，不得自动替换 |
| 409 | `command_failed`、`command_unknown` | 已失败或上个进程未完成确认，须按原任务核对 |
| 409 | 旧版任务未启用持久回执 | 保留旧调用协议，不为旧任务推断执行状态 |

## 权限与安全

代次用于防止过期操作，不提供身份认证。派工记录不构成执行授权。旧客户端省略代次时仍须通过原有业务和工具权限判断。不能把回环地址或浏览器来源判断当作远程认证。迁移预览单独说明，真实目录不得用于故障演练。

## 行为约束

同一数据目录只允许一个普通服务持有调度权。竞争者启动失败且不开放端口。已提交版本与对应检查点事件原子保存，随后才通知客户端。重启后从原任务标识重新查询，按最后已处理的任务序号补发，消费方按任务和序号去重。控制命令收到冲突时禁止盲目重试。

## 调用示例

在有权访问当前 Server 的 Web 工作台开发者控制台查看第一项任务的当前身份。

```js
const { runtimeGeneration } = await fetch("/api/health").then(r => r.json())
const { tasks } = await fetch("/api/tasks").then(r => r.json())
console.log(runtimeGeneration, tasks[0]?.runtime)
```

## 兼容性与变更记录

2026-12-17 新增命令与审批去重，另见[检查点投递](2026-12-17-runtime-delivery.md)。增加运行身份、进度版本、换代保护和检查点事件。旧任务沿用原标识和原入口。参见[旧任务兼容性预览](2026-12-17-runtime-migration.md)。
