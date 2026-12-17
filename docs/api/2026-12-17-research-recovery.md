# 科研任务的阶段恢复与推理回执

服务重启后，用原任务 ID 查询当前阶段。若推理费用未知，先核对供应商记录。若外部作业结果未知，先核对现场和原作业回执。

## 接口元信息

| 项目 | 内容 |
| --- | --- |
| 接口标识 | `GET /api/tasks/:id`、`GET /api/tasks/:id/events`、`POST /api/tasks/:id/commands` |
| 用途 | 查看原科研任务阶段、核对模型活动，在允许的边界内继续任务 |
| 调用方 | Web 工作台、桌面工作台、受信本地客户端 |
| 提供方 | Yunfeng Server 任务与科研模块 |
| 稳定性 | 实验性 |
| 引入版本 | 应用 0.1.0，2026-12-17 |
| 维护方 | Yunfeng Server |
| 环境与 Base URL | 普通 Server 绑定的本机回环端口，前缀 `/api` |
| 认证方式 | 沿用本机服务访问控制。通过网关访问时另需网关 Bearer 认证 |
| Content-Type | 命令请求、普通响应和错误体使用 `application/json`。成功订阅返回 `text/event-stream` |

## 请求

任务创建、权限配置和其他命令见[科研自主任务](2026-10-15-research-runtime.md)。任务代次与事件序号见[运行时契约](2026-12-17-agent-runtime.md)。

| 字段 | 位置 | 类型 | 必填 | 默认值 | 约束 | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | 原任务 ID | 不接受模型会话 ID 或活动 ID 代替 |
| `afterSeq` | query | integer | 否 | 当前最新序号 | 非负安全整数 | 仅事件接口，传 0 回放可用历史 |
| `Last-Event-ID` | header | string | 否 | — | 同任务有效事件序号 | 与查询游标取较大有效值，超过最新序号时取最新值 |
| `type` | body | string | 命令必填 | — | 本文使用 `retry` | 显式请求继续，仍须满足当前审批和核对要求 |
| `expectedGeneration` | body | integer | 否 | — | 当前服务代次 | 从健康接口读取，防止向已换代的服务发送旧命令 |

## 响应

查询成功返回 HTTP 200 和 `{ task }`。任务列表中的 `tasks[]` 与任务事件中完整的 `task_updated.data` 使用同一公开视图。部分状态事件仅含变化字段。命令受理返回 HTTP 200 和 `{ "ok": true, "result": { "ok": true } }`，后续进度由任务详情和 SSE 确认。

以下字段位于 `task.autonomy`，只描述科研恢复相关的增量与关联字段。

| 字段 | 类型 | 必定返回 | 约束 | 说明 |
| --- | --- | --- | --- | --- |
| `phase`、`reason` | string | 是 | 既有阶段、可读原因 | `PAUSED` 时由用户核对原因 |
| `cycle`、`maxCycles` | integer | 是 | 已用轮数、当前轮次上限 | 恢复同轮推理或重新申请同一计划的授权不增加轮数 |
| `planVersion` | integer | 否 | 已提交计划对应的正整数轮次 | 与 `cycle` 相等才可视为本轮已提交计划 |
| `interruptedPhase` | string | 否 | 既有科研阶段 | 需要接续的阶段，通常为 `PLANNING` 或 `REFLECTING` |
| `jobId`、`result.job_id`、`lastResult.job_id` | string | 否 | 已登记的作业身份 | 分别用于定位当前作业、待反思结果和已反馈结果 |
| `decision.budget.limit`、`decision.budget.spent` | number | 否 | 非负相对成本单位 | 余额为差值。相对预算与模型供应商费用分开核对 |
| `modelActivities[]` | object | 否 | 每次尝试一项 | 旧任务和未请求模型的任务可省略 |

每个 `modelActivities[]` 元素包含以下字段。

| 字段 | 类型 | 必定返回 | 约束 | 说明 |
| --- | --- | --- | --- | --- |
| `kind`、`key` | string | 是 | `model` 和非敏感语义标识 | 反思键关联对应作业 |
| `phase`、`cycle` | string、integer | 是 | 推理阶段、所在轮次 | 如 `decide`、`plan`、`relate`、`reflect` |
| `model.provider`、`model.modelId` | string | 是 | 实际选择的模型服务和模型 ID | 不含服务地址和凭据 |
| `version` | integer | 是 | 当前为 1 | 结构化推理结果契约版本 |
| `activityId`、`attemptId` | string | 是 | 两个独立 ID | 同一活动重试保留前者，更换后者 |
| `attempt` | integer | 是 | 1 或 2 | 结构修正与显式重试共用次数 |
| `status` | string | 是 | `running`、`succeeded`、`failed`、`unknown`，公共活动另保留 `cancelled` | 成功指结构化推理输出已提交，实验结果另行验收 |
| `startedAt`、`completedAt` | string | 前者是，后者否 | ISO 8601 时间 | 尝试开始与本地结束记录 |
| `receipt` | string | 否 | `sha256:` 加 64 位十六进制摘要 | 已提交结构化结果的校验摘要 |
| `tokenCeiling` | integer | 否 | token 数 | 预算预留上界，取当前模型配置的上下文窗口与最大输出之和。实际用量以有效回执为准 |
| `costStatus` | string | 是 | `reserved`、`unknown` | 请求前预留一次尝试。尚无账单确认时费用未知，不退还尝试次数 |
| `usage.inputTokens`、`usage.outputTokens`、`usage.totalTokens` | integer | 否 | 非负 token 数 | 供应商提供有效用量时记录，缺省不能当作免费 |

## 错误码

| 代码 | 含义 | 可重试 | 处理建议 |
| --- | --- | --- | --- |
| HTTP 400 `bad_request` | 命令字段无效 | 修正后 | 校验命令类型与参数 |
| HTTP 404 `task_not_found` | 原任务不存在 | 否 | 核对所连接服务与任务 ID |
| HTTP 409 `stale_generation` | 命令对应过期服务代次 | 重新核对后 | 刷新健康状态与任务详情 |
| HTTP 409 `job_review_required`、`job_review_conflict` | 外部作业待核对或引用失效 | 核对后 | 停止自动重发，确认原作业与尝试身份 |
| HTTP 500 `command_failed` | 服务无法完成命令 | 查明原因后 | 重新查询当前状态和可用容量，不循环提交 |

模型供应商的失败异步呈现在任务阶段和已脱敏的原因中。HTTP 503 等供应商状态码可出现在原因中，客户端不应按原因文本自行重试。

## 权限与安全

- 观察原文和私有推理缓存不进入任务列表、详情或任务事件。计划、实际结果与审批仍沿用既有科研契约，须由获授权的客户端查看。
- 选择模型时，任务显式设置优先，随后依次查看项目环境和用户默认模型。首次发起执行模型请求时，服务会把实际身份写回 `task.model`。独立的 `decisionModel` 只负责策略，不能改写执行模型。既有选择不可用时暂停，避免静默改投其他模型。
- 任务恢复不继承一次性执行授权。审批丢失或已过期时，旧批准不能继续执行。模型输出不授予文件、命令、联网或硬件权限。
- 不得用供应商返回的错误正文、凭据、会话或客户端自报的活动结果替换服务端回执。

## 行为约束

模型请求按阶段组装。决策读取当前目标、候选与最近证据，规划读取所选节点、实际权限和验收条件，反思仅核对本次作业与相关证据。历史、长文件、技能和工具输出使用必要节选或摘要，引用材料保留来源与版本。文件补交清单和报告发布的内部记录留在本地。模型上下文不足时优先压缩证据，无法容纳必要约束时停止请求。上述筛选只影响模型输入，服务端仍用原始事实和权限作出验收及授权判断。

每份观察文件先取至多 600 字符的相关完整语句。若超出预算，再缩至 120 字符，保留文件引用和内容摘要。按 UTF-8 字节数保守估算模型输入，预留消息封装和输出空间。此估计用于本地拦截，与供应商分词结果可有差异。模型格式纠正使用新的无工具会话，无效草稿不会再次送给模型。

| 中断位置 | 原任务接续规则 |
| --- | --- |
| 观察 | 重新读取现场，再决定是否进入新轮次 |
| 规划中的推理 | 已确认输出按同轮次、契约、模型与输入复用。无法确认的请求保留原身份和未知费用，暂停等待显式操作 |
| 计划已提交 | 校验现场后复用原计划。需要授权时申请新审批。等待数据且事实未变时继续等待 |
| 作业执行 | 提交前登记作业身份与相对成本。缺少终态回执时暂停核对，不自动重做未知动作 |
| 结果已到、反思中断 | 保留原作业和产物，只接续反思。同一结果仅反馈一次 |
| 已暂停或已终结 | 无自动唤醒。变更目标或模型后旧计划不再作为可审批版本 |

```mermaid
sequenceDiagram
  participant C as 工作台
  participant S as 科研服务
  participant M as 模型服务
  S->>S: 提交活动与尝试身份
  S->>M: 请求本阶段结构化输出
  alt 输出已确认
    M-->>S: 返回结果与可选用量
    S->>S: 校验并提交结果
    S-->>C: 发布可见活动状态
  else 进程中断且回执未知
    C->>S: 查询原任务
    S-->>C: 暂停，保留未知费用
    C->>S: 核对后显式继续
    S->>S: 复查事实、版本与剩余次数
  end
```

外层同一任务的生命周期命令串行处理。[科研调度](2026-12-17-runtime-scheduler.md)共用四个执行槽，空闲等待不占槽，核心推理每次最多 120 秒。已登记推理关闭 SDK 隐式重试，结构修正与显式重试合计最多两次尝试。达到上限后需要核对输入或调整方案。事件回放不提交模型请求，客户端按原任务 ID 与事件序号去重。

## 调用示例

在有权访问该服务的工作台中查看首个科研任务的公开回执。此示例只读，不触发继续或审批。

```js
const { tasks } = await fetch("/api/tasks").then(r => r.json())
const research = tasks.find(item => item.mode === "research")
if (research) {
  const { task } = await fetch("/api/tasks/" + encodeURIComponent(research.id)).then(r => r.json())
  console.log(task.autonomy.phase, task.autonomy.reason)
  console.table(task.autonomy.modelActivities ?? [])
}
```

## 兼容性与变更记录

2026-12-17 在既有科研检查点版本 1 上增加可选的计划版本、推理活动和中断阶段。客户端须接受缺少上述字段的旧任务。未保存的旧版计划版本、推理用量和回执不能从模型会话推断。进程级恢复与隔离 HTTP 供应商验证不涵盖任意断电、供应商最终账单、桌面原生宿主或真机执行。
