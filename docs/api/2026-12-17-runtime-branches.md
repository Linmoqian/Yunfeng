# Agent Runtime 科研分支与顺序合并

## 接口元信息

| 项目 | 内容 |
| --- | --- |
| 接口标识 | `POST /api/runtime/branches` |
| 用途 | 由已暂停的科研任务发起有界对照实验，在父任务中逐一核对分支产物 |
| 调用方 | 本机科研工作台、受信管理工具 |
| 提供方与维护方 | 云枫 Server 的任务与科研模块 |
| 接口类型与环境 | HTTP API，普通本机 Server，`http://127.0.0.1:<已绑定端口>` |
| 稳定性与引入版本 | 实验性，应用 `0.1.0` |
| 认证与格式 | 本机进程边界与浏览器来源检查，请求和响应采用 UTF-8 `application/json` |

## 请求

| 字段 | 位置 | 类型 | 必填 | 默认值 | 约束 | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| `Origin` | header | string | 否 | — | 本机前端 | 浏览器自动设置，命令行可省略 |
| `action` | body | string | 是 | — | `start`、`inspect`、`reconcile`、`cancel` | 发起、只读查询、重新核对或终止批次 |
| `taskId` | body | string | 是 | — | 已登记的科研父任务 | 从任务详情读取 |
| `expectedVersion` | body | number | 修改时必填 | — | 安全整数 | 父任务当前 `runtime.version`，查询时不传 |
| `branches` | body | object[] | 发起时必填 | — | 2 至 4 项 | 只在 `start` 时传入 |
| `branches[].key` | body | string | 是 | — | 1 至 40 位字母、数字、下划线、短横线 | 同一批内唯一，区分大小写 |
| `branches[].goal` | body | string | 是 | — | 1 至 500 字符 | 单个分支的具体目标 |
| `branches[].dependsOn` | body | string[] | 否 | 空数组 | 0 至 3 个不同的同批编号 | 允许前向引用，拒绝未知依赖、自环和间接循环 |
| `branches[].decisionBudget` | body | number | 是 | — | 大于 0 且不超过 1000，最多 6 位小数 | 从父级可用余额中一次分配的决策估值 |
| `branches[].artifact` | body | string | 是 | — | 最长 150 字符 | 子目录下的 `.lin/experiments/<文件名>`，允许 txt、json、md 或 csv 格式 |

## 响应

HTTP 200 表示本次操作已受理。没有已登记批次的父任务在 `inspect` 时只返回前两项。其余情况按下表返回已持久化的批次，缺失可选字段时省略。

| 字段 | 类型 | 必填 | 约束 | 说明 |
| --- | --- | --- | --- | --- |
| `taskId` | string | 是 | 原任务编号 | 父任务 |
| `version` | number | 是 | 当前运行时版本 | 下一次写操作前重新核对 |
| `id` | string | 有批次时 | UUID | 批次唯一编号 |
| `status` | string | 有批次时 | `active`、`completed`、`cancelling`、`cancelled` | 等待核对、产物已全部核对、正在取消或已取消 |
| `branches` | object[] | 有批次时 | 2 至 4 项 | 原始目标、约束和依赖，按稳定拓扑顺序排列 |
| `branches[].directory` | string | 是 | 父项目内相对路径 | 子任务根目录 |
| `branches[].folderId` | string | 是 | 不透明标识 | 已登记的目录身份，只用于核验 |
| `branches[].childTaskId` | string | 否 | 已登记的任务编号 | 未启动的分支不提供。用任务详情接口查看实际阶段 |
| `branches[].budget` | object | 是 | [子任务额度](2026-12-17-runtime-budget.md) | 固定分配的任务限额，含有父级已设置的截止时间 |
| `branches[].blocked` | string | 否 | 简短原因 | 启动或合并需要人工检查 |
| `merged` | object[] | 有批次时 | 数量不超过分支数 | 已核对的有序前缀，初始为空 |
| `merged[].key`、`merged[].childTaskId` | string | 是 | 与分支相符 | 原件归属 |
| `merged[].path` | string | 是 | 父任务内相对路径 | 指向原件 |
| `merged[].digest` | string | 是 | `sha256:` 加 64 位十六进制 | 与分支写入回读结果一致 |
| `merged[].jobId` | string | 是 | 作业编号 | 实际写入并完成分支实验的作业 |
| `merged[].verificationJobId` | string | 是 | 作业编号 | 最终核验子目标的作业 |
| `merged[].evaluation` | object | 是 | `passed` 为 true，`reason` 是说明文本，`actual` 可为实测布尔值 | 已验证的文件条件 |

## 错误码

失败响应含 `error.code`、`error.message` 和 `error.retryable`，来源被拒时只保证 HTTP 状态。

| 代码 | 含义 | 可重试 | 处理建议 |
| --- | --- | --- | --- |
| 400 `invalid_branch` | 字段、依赖、精度或产物名无效 | 否 | 修正整批声明。设备名、敏感名称、路径穿越、重复编号和环均被拒绝 |
| 403 | 来源不受信 | 否 | 改用本机工作台 |
| 409 `branch_conflict` | 任务不存在、版本失效、控制占用、已有批次、额度不足或目录不可用 | 否 | 查询现状，暂停父任务并确认权限和余额，避免无条件重发 |

## 权限与安全

- 仅普通本机 Server 支持本流程，需支持独占建文件的本地文件系统。已连接的桌面原生文件宿主没有独占补交能力时，分支写入会失败。请先确认宿主能力。
- 父任务须为已登记、暂停且没有在途作业和审批的科研任务，保留已选模型、主体与项目。使用显式自治等级时须有 L3 以上及读、处理、持久化和模型用途授权。旧版任务仍需具备实验目录写权限。
- 子任务仅在独立目录中读取文件和独占创建声明的单一产物。禁止命令、共享写入、硬件与发布。启动时检查目录为空，观察、执行与合并时核对目录身份。启动和写入拒绝链接路径，合并同时检查普通文件与单一硬链接。目录身份校验无法阻止恶意本机进程在检查后瞬间替换路径。
- 不继承任务信任、命令许可、技能及后续探索授权。目标、相对路径和检查结果限获准的本机工作台查看。日志与对外消息不得携带文件正文、目录身份或敏感目标。
- 直接追加子任务或在分支运行中追加父任务额度会被拒绝。任务原有削减入口仍可进一步收紧限制。主体和全局限制继续按实际活动核验。

## 行为约束

```mermaid
sequenceDiagram
    participant O as 本机工作台
    participant P as 父任务
    participant A as 分支 A
    participant B as 分支 B
    O->>P: 提交目标、依赖、额度、产物
    P->>P: 核对目录与版本，保存批次和额度
    par 无前置依赖
        P->>A: 启动独立任务
    and
        P->>B: 启动独立任务
    end
    B-->>P: 先完成，保留原件
    A-->>P: 完成，通知核验
    P->>P: 按 A、B 顺序核对作业、摘要和终态
    P-->>O: 批次已完成，父目标仍等待人工继续
```

1. 每个科研根任务至多登记一个批次，子任务不可继续分支。排序时反复选择请求中第一项依赖已排好的分支。没有前置依赖的任务可并行。后继只在所有直接前置均有可复验产物后启动。目录形如 `.lin/experiments/branches/<批次编号>/<从 1 开始的序号>/`，原文件不改名、不搬移。
2. 一次性从父级决策额度中扣除各支估值之和，已分配记录保留到批次结束或取消。计数上限按剩余额度除以分支数向下取整，再按每支上限截取。非并发项从已有限额中等量扣减，未使用的配额不自动返还。父任务冻结期间，子任务分别占用已分配的并发槽，结束后释放。共享计数只累加真实尝试。独立计量方式见[科研活动预算](2026-12-17-runtime-budget.md)。
3. 每个分支初始 3 轮，最多 6 次模型请求、2 次作业、1 次重试、1 个并发槽、65,536 字节写入和 4,320,000 毫秒活动时间。已有限额可能进一步降低这些值。启动须至少容纳每支 4 次请求和 2 次作业。只有设置令牌限制时才要求已有对应模型的可核对上界，按一次决策和三次执行模型调用核验。无从分配的周期额度、严格金额和已过期额度拒绝启动。
4. 服务启动时恢复在途批次，通过子任务终态事件触发核对。依次核验写入作业、文件摘要和最终验收作业后，父任务只保存有序回执。人工结束、文件被换、摘要不符均不能作为验收成功。子任务可独立等待或暂停，未知副作用保持待核对。
5. `inspect` 只读，`reconcile` 可在原件恢复后重新核对，满足条件时也可能启动未开始的下游任务。它不会重做已登记的作业。收到超时或连接中断先查询原批次，按当前版本决定下一次操作。
6. `cancel` 先登记终止状态，归档尚未结束的子任务，保留已核验回执、原件和额度记录。批次完成或取消后仍由工程师决定是否继续父目标。原任务详情、命令与事件沿用[科研任务恢复契约](2026-12-17-research-recovery.md)。

## 调用示例

下例在已暂停的科研任务详情页执行。`taskId` 取当前父任务，两个分支将调用该任务绑定的模型并消耗额度。执行前请核对授权与可用金额。

```js
const request = body => fetch("/api/runtime/branches", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ ...body, taskId })
}).then(r => r.json())

const parent = await request({ action: "inspect" })
const artifact = ".lin/experiments/result.json"
const batch = await request({
  action: "start",
  expectedVersion: parent.version,
  branches: [
    { key: "A", goal: "核验样本 A，并将测量结果写入声明文件", decisionBudget: 0.5, artifact },
    { key: "B", goal: "核验样本 B，并将测量结果写入声明文件", decisionBudget: 0.5, artifact }
  ]
})
console.log(batch.error ?? batch.status)
```

没有登记批次时，查询仅返回任务编号与当前版本。

```json
{"taskId":"research-example","version":8}
```

再次使用旧版本启动时，服务返回 HTTP 409。

```json
{"error":{"code":"branch_conflict","message":"分支条件已变化，请暂停任务后核对","retryable":false}}
```

## 兼容性与变更记录

旧任务无分支时不改变启动或恢复流程。调用方须容忍新增可选字段。暂无废弃计划。

| 日期 | 版本 | 变更类型 | 内容 | 迁移说明 |
| --- | --- | --- | --- | --- |
| 2026-12-17 | 0.1.0 | 兼容 | 新增实验分支、独立额度和父任务回执核对 | 保留原科研入口，按需使用 |
