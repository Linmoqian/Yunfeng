# 科研作业核对与文件补交

## 接口元信息

| 项目 | 内容 |
| --- | --- |
| 接口标识 | `GET /api/tasks/{id}`、`POST /api/tasks/{id}/commands`、`POST /api/tasks/{id}/interventions/{requestId}` |
| 用途 | 查询原作业、核对执行结果，在重新批准后补交缺失文件或执行新计划 |
| 调用方 | 本机科研工作台 |
| 提供方 | yunfeng-server |
| 稳定性 | 实验性 |
| 引入版本 | 0.1.0 开发版，P2 |
| 维护方 | Server 科研模块 |
| 环境与 Base URL | 本机回环服务，地址随工作台配置，见[后端接口](backend-api.md) |
| 认证 | 本机信任范围，命令校验浏览器来源。作业标识仅用于核对 |
| 请求与响应类型 | `application/json`，UTF-8 |

## 请求

先查询任务，找到 `task.autonomy.jobActivities` 内当前作业的 `kind=job` 记录。核对时必须使用这一行的作业号和尝试号。确认缺少回执时，先保留原记录。

| 字段 | 位置 | 类型 | 必填 | 默认值 | 约束 | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| id | path | string | 是 | — | 现有科研任务标识 | 查询、命令和审批使用同一任务 |
| type | body | string | 命令必填 | — | `retry` | 普通重试不带下列核对对象 |
| jobReview | body | object | 否 | — | 仅用于有未知影响的已暂停科研任务 | 一次只提交一个决定 |
| jobReview.jobId | body | string | 核对必填 | — | 当前原作业号 | 保留原始执行身份 |
| jobReview.attemptId | body | string | 核对必填 | — | 当前作业尝试号 | 防止过期决定误用 |
| jobReview.decision | body | string | 核对必填 | — | `record`、`abandon`、`replan` | 分别为登记凭据、放弃原作业、重新规划 |
| jobReview.evidence | body | string | 仅 `record` 必填 | — | 1 至 96 个字符，以英文字母或数字开头，后续允许英文字母、数字及 `._:-` | 可公开的外部凭据引用 |
| jobReview.acceptRisk | body | boolean | 仅 `replan` 必填 | — | 仅接受 `true` | 确认原外部影响仍有不确定性 |
| requestId | path | string | 审批必填 | — | 当前 `task.autonomy.approvalId` | 每次单独授权 |
| decision | body | string | 审批必填 | — | `approve`、`reject` | 审批请求体只需提供此项 |

命令可带 `expectedGeneration` 与 `idempotencyKey`，规则见[运行时身份与版本](2026-12-17-agent-runtime.md)。不同决定使用不同请求标识。

## 响应

查询成功返回 HTTP 200 和 `task`。以下字段相对于 `task.autonomy`。活动按实际登记顺序返回，旧任务可能没有这些字段。

| 字段 | 类型 | 必定返回 | 约束 | 说明 |
| --- | --- | --- | --- | --- |
| jobActivities | array | 否 | 当前任务内的作业和步骤 | 同一批写入逐文件登记 |
| jobActivities[].kind | string | 是 | `job`、`file`、`tool`、`hardware` | 作业、文件、其他工具或硬件 |
| jobActivities[].jobId | string | 是 | 作业标识 | 与该次 `result.job_id` 或 `lastResult.job_id` 关联 |
| jobActivities[].activityId | string | 是 | 逻辑活动标识 | 已确认失败文件补交时沿用 |
| jobActivities[].attemptId | string | 是 | 每次尝试唯一 | 人工核对取作业行的值 |
| jobActivities[].attempt | number | 是 | 从 1 开始的整数 | 尝试序号 |
| jobActivities[].key | string | 是 | 按原作业号和可选步骤序号生成 | 补交保留原失败文件的键 |
| jobActivities[].stepIndex | number | 否 | 从 0 开始的整数 | 在本次计划中的步骤位置 |
| jobActivities[].status | string | 是 | `running`、`succeeded`、`failed`、`cancelled`、`unknown` | 作业结束与外部影响确认分开显示 |
| jobActivities[].startedAt | string | 是 | ISO 8601 | 开始时间 |
| jobActivities[].completedAt | string | 否 | ISO 8601 | 记录终态或未知的时间 |
| jobActivities[].receipt | string | 否 | `sha256:` 摘要或工具调用号 | 作业取结果摘要，文件取回读内容摘要，其他工具取调用号 |
| jobActivities[].planVersion | number | 否 | 本次计划所属轮次 | 核对补交版本 |
| jobActivities[].planDigest | string | 否 | SHA-256 摘要 | 校验原节点、步骤及验收条件 |
| jobActivities[].retryOf | string | 否 | 原作业号 | 补交作业的来源 |
| jobActivities[].reviews | array | 否 | 每项作业至多 16 条 | 人工处理记录 |
| jobActivities[].reviews[].decision | string | 是 | 与核对请求一致 | 历次决定 |
| jobActivities[].reviews[].at | string | 是 | ISO 8601 | 登记时间 |
| jobActivities[].reviews[].evidence | string | 否 | `record` 的短引用 | 不代表外部成功证明 |
| jobActivities[].reviews[].acceptRisk | boolean | 否 | `replan` 时为 `true` | 已确认风险 |
| plan.fileRetry.jobId | string | 否 | 原作业号 | 补交计划由服务端产生 |
| plan.fileRetry.confirmed[].path | string | 否 | 项目内路径 | 已完成文件 |
| plan.fileRetry.confirmed[].receipt | string | 否 | SHA-256 摘要 | 批准后复查的内容凭据 |

命令和审批成功均返回 HTTP 200、`ok: true`。首次命令还返回 `result.ok: true`。命令成功表示已受理，实际执行结果以重新查询的任务为准。带请求标识的重复命令可返回 HTTP 202、`duplicate: true`、`pending: true` 和 `activityId`，仅表示原操作仍在处理。

## 错误码

| 代码 | 含义 | 可重试 | 处理建议 |
| --- | --- | --- | --- |
| 400 `bad_request` | 命令或审批格式无效 | 修改后 | 按该入口的数据格式提交 |
| 403 | 浏览器来源不受信任 | 否 | 使用受信本机工作台 |
| 404 `task_not_found` | 任务不存在 | 否 | 返回任务列表 |
| 404 `intervention_not_found` | 原授权过期或已处理 | 否 | 查询新的审批标识 |
| 409 `job_review_required` | 外部执行影响未核实 | 否 | 读取原作业并由工程师决定 |
| 409 `job_review_conflict` | 任务、命令、作业、尝试或决定不匹配 | 核实后 | 刷新快照，检查当前身份和决定格式 |
| 500 `command_failed` | 服务未能确认命令 | 否 | 先查快照与外部事实，禁止盲目重投 |

## 权限与安全

审核决定必须来自本机受信调用方。凭据仅填写公开索引号，不提交密钥、报告正文、命令参数或终端输出。`record` 和 `abandon` 保留未知状态与既有成本。`replan` 仅允许新规划执行前再次申请授权。审批结束后还会复核计划与项目现状，服务重启后旧授权失效。

## 行为约束

当报告数值已达标而最后的组件更新失败时，任务停在 `PAUSED`，保留失败作业。在能证明最后失败的是同一报告的展示步骤时，`plan.pendingPublication` 带原 `jobId`、`nodeId`、报告相对路径 `source` 与 SHA-256 摘要 `digest`。工程师核对后发送 `retry`，只允许一次指向原报告的 `update_component`。读取时再次核对报告摘要，禁止用其他步骤或其他报告代替。发布与复验都通过才完成。

- 执行动作开始前先登记身份。中断时保留已确认的文件回执，未确认结果标为 `unknown`。即使任务已取消，执行中的命令仍可能产生外部影响。
- 原作业存在未知影响时，`retry`、`reopen`、`prompt`、`steer` 和 `followUp` 均不能代替核对。相同引用重复登记仅保留一次。
- 普通 `retry` 针对同轮次纯 `write_file` 计划，若前序文件已确认、下一件已确定未提交，工作台会收到仅含未完成项的新审批。批准后先核对原摘要及所有补交目标。目标有人写入即暂停，已确认文件不会重写。独占创建失败时不回退到覆盖写入。
- 当前补交仅支持能独占创建的独立 Server。原生宿主失联、无法确认写入与取消后的未知结果须先核对，不能推断未执行。

```mermaid
sequenceDiagram
    participant W as 工作台
    participant S as Server
    participant P as 项目
    W->>S: 查询原任务和活动
    alt 外部影响未知
        W->>S: 登记凭据或放弃原作业
        S-->>W: 保留原证据并暂停
        W->>S: 确认风险并请求重新规划
    else 纯文件批次存在确定未提交项
        W->>S: 请求补交
    end
    S-->>W: 展示本次实际计划并等待新授权
    W->>S: 批准当前计划
    S->>P: 核对现状后仅提交获准动作
    P-->>S: 返回执行结果
    W->>S: 查询最新任务和回执
```

## 调用示例

在本机工作台查询任务，将原作业行的真实标识代入 `POST /api/tasks/{id}/commands`。以下示例只登记一个公开引用。

```json
{
  "type": "retry",
  "jobReview": {
    "jobId": "00000000-0000-4000-8000-000000000001",
    "attemptId": "00000000-0000-4000-8000-000000000002",
    "decision": "record",
    "evidence": "lab.receipt-42"
  }
}
```

## 兼容性与变更记录

2026-12-17 增加可选作业活动、人工核对和纯文件补交。既有任务缺少作业身份时沿用旧恢复流程。旧客户端遇到 `job_review_required` 时须停止重试，升级至支持核对的客户端。推理中断与恢复另见[科研恢复](2026-12-17-research-recovery.md)。
