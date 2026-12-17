# Agent Runtime 本机主体与项目作用域

## 接口元信息

| 项目 | 内容 |
| --- | --- |
| 接口标识 | `GET /api/runtime/agents`、`POST /api/runtime/agents`、`POST /api/tasks` 的可选 `agentId` |
| 用途 | 登记长期主体，在同一项目的工作流和会话中复用主体 ID |
| 调用方 | 本机工作台、受信任的本机管理工具 |
| 提供方与维护方 | Yunfeng Server 的任务和运行时模块 |
| 类型与环境 | HTTP API，普通本机 Server，`http://127.0.0.1:<已绑定端口>` |
| 稳定性与引入版本 | 实验性，应用 `0.1.0`，主体档案版本 1 |
| 认证与格式 | 沿用本机进程边界及浏览器来源检查。GET 无正文，POST 请求和响应使用 UTF-8 `application/json` |

## 请求

GET 列出显式登记的本机主体。POST 传 `{action:"available",cwd}` 时只读查询已选项目的主体。目录须为可访问的绝对路径，以实际目录匹配。查询中不接受登记字段。POST 登记使用下表字段，无路径参数、查询参数、Cookie 或附加幂等键。未列出的登记字段会被拒绝。

| 字段 | 位置 | 类型 | 必填 | 默认值 | 约束 | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| `Origin` | header | string | 否 | — | 本机前端 | 浏览器自动设置，命令行可省略 |
| `name` | body | string | 是 | — | 去除首尾空白后 1 至 80 个 UTF-16 代码单元，不含控制、格式或换行字符 | 显示名，不能凭同名继承身份 |
| `cwd` | body | string | 是 | — | 已存在的项目目录绝对路径 | 使用解析后的实际目录限定任务作用域 |
| `declarations` | body | array | 否 | `[]` | 最多 64 项，种类和引用的组合唯一 | 本机声明的能力或长期记录引用 |
| `declarations[].kind` | body | string | 是 | — | `model`、`tool`、`skill`、`knowledge`、`goal`、`subscription`、`budget`、`device`、`resource` | 模型、工具、技能、知识、目标、订阅、预算、设备或资源 |
| `declarations[].ref` | body | string | 是 | — | 1 至 96 个英文字母、数字、下划线、点或连字符，以字母或数字开头 | 非敏感标识，不能填路径、密钥或正文 |
| `declarations[].version` | body | number | 是 | — | 正安全整数 | 所引用记录的声明版本 |
| `memberships` | body | array | 否 | `[]` | 最多 32 项，三项标识的组合唯一 | 待核验的团队成员引用 |
| `memberships[].teamId`、`memberships[].nodeId`、`memberships[].memberId` | body | string | 是 | — | 各为小写 UUID | 所属团队、节点和成员身份，不接收凭据、角色或权限 |

`POST /api/tasks` 继续使用[原创建契约](2026-12-17-agent-runtime.md)，增加以下选择方式。

| 字段 | 位置 | 类型 | 必填 | 默认值 | 约束 | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| `agentId` | body | string | 否 | `local` | `local` 或已登记主体 ID | 个人工作流、开发和科研入口支持复用，指定已登记主体时需传匹配的 `cwd` |

显式选择主体仅接收原业务所需的 `cwd`、`mode`、`message`、`model`、`allowedTools` 或 `workflow`。科研模式另外保留 `skills`、`decisionModel`、`decisionBudget`、`maxCycles`、`permissions`、`authority`、`budget`、`explorationBudget`、`brief`、`acceptance`、`continuation`。后续运行沿用该项目的原主体，客户端不能提交服务端生成的 `origin`。团队指派单独登记，不能同时传入 `assignment` 和 `agentId`。

## 响应

成功返回 HTTP 200。登记响应为 `{agent}`。查询响应含 `defaultAgentId`、`agents` 和 `total`，分别为字符串 `local`、按 ID 升序排列的档案数组和显式登记数量。默认主体不计入该数量。查询不分页。`available` 仅统计当前项目，不返回项目位置。下表各项同时适用于 `agent` 和 `agents[]`。

| 字段 | 类型 | 必定返回 | 约束 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | string | 是 | 本机生成的小写 UUID | 跨会话、跨进程复用的主体标识 |
| `name` | string | 是 | 同请求 | 显示名 |
| `source`、`version` | string、number | 是 | `local_registration`、`1` | 本机登记来源和档案版本 |
| `activation` | string | 是 | `on_demand` | 按需创建执行实例，登记本身不唤醒任务 |
| `declarations` | array | 是 | 同请求 | 每项保留 `kind`、`ref`、`version` 并附带字符串 `source=declared` |
| `permissions` | array | 是 | 本版为 `[]` | 登记获得的额外权限为空 |
| `availability` | array | 是 | 仅列模型、设备和资源 | 区分声明和本次执行时的实测状态 |
| `availability[].kind`、`availability[].ref` | string | 是 | 对应原声明 | 待核验对象 |
| `availability[].status`、`availability[].reason` | string | 是 | `unverified`、`runtime_check_required` | 档案接口不调用模型、不连接设备、不预留资源，执行时仍须检查 |
| `memberships` | array | 是 | 同请求 | 每项保留原三项标识，额外字段见下两行 |
| `memberships[].source`、`memberships[].version` | string、number | 是 | `declared`、`1` | 成员引用的声明来源与版本 |
| `memberships[].status`、`memberships[].reason` | string | 是 | `unverified`、`team_proof_required` | 需要团队服务核实归属，当前不授予成员权限 |

任务创建和重查时 `task.runtime.agentId` 保留所选主体。会话、目标、工作流及运行各用独立标识。主体档案不会复制到任务正文或模型提示词。

## 错误码

主体业务错误返回 `error.code`、`error.message` 和 `error.retryable=false`。来源与原业务校验沿用既有 HTTP 错误格式。

| 代码 | 含义 | 可重试 | 处理建议 |
| --- | --- | --- | --- |
| 400 `invalid_profile` | 名称、目录或引用无效，包含重复引用或未知字段 | 否 | 修正档案，仅保留声明引用 |
| 403 `agent_scope_denied` | 身份未知，缺少匹配项目，混用团队成员权利或包含越界字段 | 否 | 重新核对主体与原项目，按独立入口处理团队指派 |
| 403 | 浏览器请求来源越界 | 否 | 使用受信任的本机前端 |
| 404 | 当前服务不提供此路由 | 否 | 检查普通 Server 地址与版本 |
| 500 | 服务或存储异常 | 修复后 | 先查询存量再决定是否补登记一次 |

## 权限与安全

仅用于受信任的本机调用方。浏览器来源限 HTTP、HTTPS 或 Tauri 的 `localhost`、`127.0.0.1`、`[::1]` 或 `tauri.localhost`。来源检查不提供跨用户认证。标识不作为授权凭据。GET 查询返回本机全部登记主体的公开档案，不返回项目绝对路径。

登记不能赋予工具、模型、知识、团队、审批或唤醒权。成员引用只表示本地声明。即使团队、节点和成员三项都匹配，仍不可把声明作为成员身份使用。支持多个引用与验证实际团队归属分开验收。

## 行为约束

1. 首次需要时登记并保留响应 ID。每个成功的登记请求创建独立主体，显示名允许相同。请求取消或断连时可能已写入，不要盲目重复登记。先重新查询并核对新 ID。
2. 登记不启动模型、执行会话、定时器或文件监控。原业务的显式任务和触发规则按各自权限检查。声明订阅、预算或技能不会自动启用它们。
3. 主体档案在本机持久化。登记时序列化写入，调用方无需轮询。GET 读取当前档案，客户端应禁用缓存，读取失败后核实服务状态再重试一次。
4. 任务在选择主体时核对真实项目目录。错误请求不得生成任务、会话或团队指派。团队上下文与角色不能通过本机档案透传。

## 调用示例

在受信任的本机工作台中，将 `projectDir` 设置为已选择的项目绝对路径。以下示例登记一次主体并取得可复用的 ID。

```js
const response = await fetch("/api/runtime/agents", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ name: "实验复核", cwd: projectDir })
})
const { agent, error } = await response.json()
console.log(agent?.id ?? error?.code)
```

成功响应示例使用虚构 ID。

```json
{"agent":{"id":"00000000-0000-4000-8000-000000000001","name":"实验复核","version":1,"source":"local_registration","activation":"on_demand","declarations":[],"memberships":[],"permissions":[],"availability":[]}}
```

跨项目使用该主体时返回 HTTP 403。

```json
{"error":{"code":"agent_scope_denied","message":"当前项目无法使用此主体","retryable":false}}
```

## 兼容性与变更记录

旧调用可继续省略 `agentId`，沿用本机默认主体。登记由服务创建 UUID，调用方不能指定或覆盖现有主体。允许新增可选响应字段，暂无废弃计划。

| 日期 | 版本 | 变更类型 | 内容 | 迁移说明 |
| --- | --- | --- | --- | --- |
| 2026-12-17 | 0.1.0 | 兼容 | 按实际项目筛选主体，科研目标可携带已登记主体 | 切换项目时重新选择，旧 GET 保留 |
| 2026-12-17 | 0.1.0 | 兼容 | 增加本机主体登记、查询和任务身份选择 | 旧调用无需修改 |
