# Agent Runtime 科研活动预算

## 接口元信息

| 项目 | 内容 |
| --- | --- |
| 接口标识 | `POST /api/tasks` 的科研预算字段，`GET` 与 `POST /api/runtime/tasks/:id/budget`，`GET` 与 `POST /api/runtime/budget`，`POST /api/tasks/:id/interventions/:requestId` |
| 用途 | 查看决策估值、推理请求和实验的预留、结算与待核对用量，按任务、主体和本机全局限制后续动作 |
| 调用方 | 本机科研工作台与受信管理工具 |
| 提供方与维护方 | 云枫 Server 的任务、科研和运行时模块 |
| 接口类型与环境 | HTTP API，普通本机 Server，`http://127.0.0.1:<已绑定端口>` |
| 稳定性与引入版本 | 实验性，应用 `0.1.0` |
| 认证与格式 | 本机进程边界及浏览器来源检查。GET 无正文，POST 请求和响应采用 UTF-8 `application/json` |

当前覆盖已登记运行时的科研推理与实验作业。全局指本机同一数据目录内的这些科研活动。开发会话、其他业务和旧版任务的独立账目不纳入此汇总。

## 请求

### 任务与共享预算

| 字段 | 位置 | 类型 | 必填 | 默认值 | 约束 | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| `id` | path | string | 任务预算接口必填 | — | URL 路径段编码 | 运行时科研任务 ID |
| `Origin` | header | string | 否 | — | 本机前端 | 浏览器自动设置，命令行可省略 |
| `decisionBudget` | body | number | 旧版决策下调时必填 | 创建时 `10` | 大于 0 且不超过 1000 | 原任务的相对决策成本上限，无货币单位 |
| `budget` | body | object | 否 | 未设置 | 仅创建科研任务时使用 | 该任务的附加限制，字段见下表 |
| `action` | body | string | 预算 POST 必填 | — | 任务用 `reduce`、`requestIncrease`，共享用 `limit` | 收紧任务额度、申请单次追加，或建立、收紧共享限额 |
| `expectedVersion` | body | number | 预算 POST 必填 | — | 安全整数 | 任务用当前 `runtime.version`，共享用目标范围的 `version`，首次建立共享限额用 0 |
| `scope` | body | string | 共享 POST 必填 | — | `global` 或 `agent` | 本机全部科研任务或指定主体 |
| `field` | body | string | 任务级单项调整必填 | — | `decisionBudget`、`maxCycles` 或已配置的计数、时长、写入量字段 | 不允许通过本操作改时区、周期或延后截止时间 |
| `limit` | body | number | 与 field 同时提供 | — | 同原字段单位和取值范围 | 变更后的绝对上限 |
| `scopeVersion` | body | number | 申请追加共享额度时必填 | — | 目标共享配置的当前版本 | 申请和批准时分别核对 |
| `agentId` | body | string | 仅共享 `limit` 的主体范围必填 | — | `local` 或已登记主体 ID | 与任务运行时身份匹配，不接收成员凭据 |
| `limits` | body | object | 共享 POST 必填 | — | 非空限制对象 | 与 `budget` 的计数、周期和截止字段相同。共享范围不接受金额字段 |

创建科研任务沿用[科研运行时](2026-10-15-research-runtime.md)与[任务身份](2026-12-17-agent-runtime.md)契约。预算接口无查询参数、Cookie 或额外幂等键，按以下规则组合字段。

- 旧版下调决策预算继续使用 `action: "reduce"`、`expectedVersion` 和 `decisionBudget`。
- 在任务预算入口提交 `action`、`expectedVersion`、`field` 和 `limit`。下调用 `reduce`，追加用 `requestIncrease`。追加共享上限在同一任务入口额外提供 `scope`、`scopeVersion`。主体由本任务确定，不接受调用方另传 `agentId`。决策成本和轮次仅限当前任务。
- `maxCycles` 是任务的轮次总上限，取 1 至 1000 的整数。通过任务详情的 `autonomy.cycle`、`autonomy.maxCycles` 核对已用和上限。变更不清空已用轮次，不提高其他限额。若新上限低于或等于已用轮次，下一次观察须等待追加。分支和后续任务仅允许收紧。
- 在共享预算入口直接提交 `action: "limit"`、`scope`、`expectedVersion`、`limits` 及主体范围的 `agentId`。该入口仅允许新增或收紧限制，不允许直接追加。

### 追加审批

任务须已暂停且没有未结束的动作。已有的[科研权限与审批](2026-12-17-runtime-authority.md)只授权实验范围。预算需按原任务的 `POST /api/tasks/:id/interventions/:requestId` 单独处理，不接受计划信任、额度替换或自报审批人。

| 字段 | 位置 | 类型 | 必填 | 默认值 | 约束 | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | 原申请任务 ID | 绑定目标 |
| `requestId` | path | string | 是 | — | 当前有效的待批项 | 对应 `pending.requestId` |
| `decision` | body | string | 是 | — | `approve` 或 `reject` | 确认本次申请或拒绝 |
| `expectedGeneration`、`idempotencyKey` | body | number、string | 否 | — | 沿用原审批入口的服务代次和请求标识约束 | 在分派审批前核验 |


### 限制字段

下表按任务的 `budget` 对象列出。共享的 `limits` 使用相同字段名。各层独立检查，省略字段不取消已有限制。

| 字段 | 位置 | 类型 | 必填 | 默认值 | 约束 | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| `requests` | body | number | 否 | 无此项限制 | 非负安全整数 | 模型请求次数，每次尝试单独计数 |
| `tokens` | body | number | 否 | 无此项限制 | 非负安全整数 | 模型总令牌数 |
| `experiments` | body | number | 否 | 无此项限制 | 非负安全整数 | 实验作业次数，单个文件步骤不重复计次 |
| `retries` | body | number | 否 | 无此项限制 | 非负安全整数 | 模型再次尝试或明确重试原作业的次数 |
| `concurrency` | body | number | 否 | 无此项限制 | 非负安全整数 | 当前在途推理和作业的本地并发数，仍受原服务容量限制 |
| `activeMs` | body | number | 否 | 无此项限制 | 非负安全整数，毫秒 | 已登记的推理与实验作业活跃用时 |
| `writeBytes` | body | number | 否 | 无此项限制 | 非负安全整数，字节 | 实验文件写入的 UTF-8 正文字节总数 |
| `deadline` | body | string | 否 | 无 | UTC ISO 8601，精确到秒或三位毫秒，末尾 `Z` | 截止后阻断新预留，不擦除在途结果 |
| `period` | body | object | 否 | 累计 | 需同时给出单位和时区 | 仅更新本组计数额度，原决策估值继续累计 |
| `period.unit` | body | string | 有周期时必填 | — | `minute`、`day`、`month` | 按当地分钟、自然日或自然月更新 |
| `period.timeZone` | body | string | 有周期时必填 | — | 运行时接受的时区，如 `Asia/Shanghai` | 响应使用规范化时区 |
| `money` | body | object | 否 | 用量模式 | 仅限任务 | 选择严格金额模式，缺可信上界时暂停 |
| `money.mode`、`money.currency` | body | string | 有金额时必填 | — | `strict`，币种为 `CNY` 或 `USD` | 不接收调用方报价 |
| `money.limit` | body | number | 有金额时必填 | — | 有限正数 | 按声明币种计的上限 |

## 响应

成功返回 HTTP 200。任务预算 GET、成功下调和提交申请返回一份任务账目。提交申请不改限额。审批成功返回 `{ "ok": true }`，任务保持暂停。共享预算 GET 返回 `{scopes: [...]}`，按存储范围标识升序排列，空数组表示未设置。共享预算 POST 返回本次修改的单个范围。无分页、筛选或跨范围合并后的余额。

| 字段 | 类型 | 必定返回 | 约束 | 说明 |
| --- | --- | --- | --- | --- |
| `taskId` | string | 任务 | 原任务 ID | 账目归属 |
| `scope`、`agentId` | string | 共享 | 同请求，后者仅主体范围返回 | 共享归属 |
| `limits` | object | 共享 | 同请求 | 该范围当前全部限制 |
| `version` | number | 是 | 正整数 | 任务检查点版本或共享配置版本，两者不可互换 |
| `decision` | object | 有决策树的任务 | `basis=estimate` | `limit`、`spent`、`remaining` 分别是原决策成本上限、累计已用和可用余额，均为非负数 |
| `changes` | array | 是 | 按提交顺序保留 | 限额变更记录，未获批的申请不增加此项 |
| `changes[].field` | string | 新记录 | 受限字段名 | 旧版省略时为决策成本 |
| `changes[].from`、`changes[].to` | number、string 或 object | 是 | 同原限制，首设时 `from` 为 null | 变更前后数值、截止时间或周期 |
| `changes[].previousVersion`、`changes[].occurredAt` | number、string | 是 | 生效前版本、UTC ISO 时间 | 任务调整使用申请前的任务版本，共享调整使用配置版本 |
| `changes[].requestId` | string | 追加时 | 本次人工审批 ID | 可与原申请核对 |
| `pending` | object | 任务有未决申请时 | 仅限原任务 | 当前追加申请 |
| `pending.field`、`pending.from`、`pending.to` | string、number、number | 有申请时 | 与原字段单位相同 | 申请的项目及新旧上限 |
| `pending.previousVersion`、`pending.approvalVersion` | number | 有申请时 | 任务版本 | 申请前及审批所绑定的版本 |
| `pending.requestId` | string | 有申请时 | 原任务审批 ID | 只能确认一次 |
| `pending.scope`、`pending.scopeVersion`、`pending.agentId` | string、number、string | 共享申请 | 主体标识仅限主体追加 | 目标共享范围和原始配置版本 |
| `shared` | array | 任务 | 未配置时为空 | 按全局、当前主体排列，只给出所属范围、版本、计量与周期，不传其他主体、变更记录和尝试明细 |
| `requests`、`tokens`、`experiments`、`retries`、`concurrency`、`activeMs`、`writeBytes` | object | 是 | 各用对应计量单位 | 计数字段见下表 |
| `writeBytes.unboundedAttempts` | number | 是 | 非负整数 | 无法提供可靠字节上界的作业数，启用限制时只要存在此类作业，可用余额就为零 |
| `deadline` | string | 否 | UTC ISO 时间 | 当前范围的截止时间 |
| `window` | object | 配置周期时 | 含 `unit`、`timeZone`、`key` 三个字符串 | `key` 为当前周期的当地年月、日期或带偏移量的分钟 |
| `money` | object | 是 | `mode` 为 `usage` 或 `strict` | 严格模式另含原 `currency` 和 `limit` |
| `money.status` | string | 是 | `none`、`unknown`、`no_verified_ceiling` | 暂无终态推理、金额未知或缺少可信价格上界 |
| `money.unknownAttempts` | number | 是 | 非负整数 | 金额仍未知的终态推理笔数。收到令牌用量也不等于确认实际金额 |
| `entries` | array | 任务 | 按开始时间升序 | 历史推理与作业尝试，跨周期保留，范围汇总不暴露明细 |
| `entries[].activityId`、`entries[].attemptId` | string | 是 | UUID | 逻辑活动与单次尝试身份 |
| `entries[].kind`、`entries[].startedAt` | string | 是 | `model` 或 `job`，ISO 时间 | 活动类别与开始时间 |
| `entries[].status` | string | 是 | `reserved`、`settled`、`unknown` | 在途、用量已确认或待核对 |
| `entries[].basis` | string | 是 | `reported`、`ceiling`、`unbounded`、`job` | 已报告用量、保守预留上界、缺上界或实验计次 |
| `entries[].tokens`、`entries[].retry` | number、boolean | 是 | 令牌数与是否重试 | 作业的令牌数为 0，缺上界时不能据此认定免费 |
| `entries[].activeMs`、`entries[].writeBytes` | object | 依计量能力而定 | 含下表前三项 | 单次活动用时和作业写入量，旧记录缺失时不能推断未消耗 |

各计数对象都有以下结构。

| 字段 | 类型 | 必定返回 | 约束 | 说明 |
| --- | --- | --- | --- | --- |
| `used` | number | 是 | 非负整数 | 当前窗口内有凭据的已用量 |
| `reserved` | number | 是 | 非负整数 | 在途预留量 |
| `unknown` | number | 是 | 非负整数 | 待核对的保守占用量 |
| `limit`、`remaining` | number | 设限时 | 非负整数 | 上限与扣除前三项后的余额，余额最低为 0 |

## 错误码

业务错误含字符串 `error.code`、`error.message` 及布尔值 `error.retryable=false`。新活动被预算阻止时任务进入 `PAUSED` 并说明原因，通过原任务查询接口核对。

| 代码 | 含义 | 可重试 | 处理建议 |
| --- | --- | --- | --- |
| 400 `bad_request` | 创建任务时限制格式错误，或请求无可靠计量来源的指标 | 否 | 核对字段、单位与数值 |
| 400 `invalid_budget` | 非法范围、请求字段、时区或预算操作 | 否 | 检查单项字段和额度范围 |
| 403 | 来源越界 | 否 | 使用可信本机入口 |
| 404 `budget_not_found` | 未找到支持的运行时科研任务 | 否 | 核对任务 ID 与模式 |
| 409 `budget_conflict` | 审批过期、仍有动作在途、直接扩额、改周期或推迟截止 | 否 | 刷新状态，先通过原业务暂停并核对未决操作 |
| 500 | 存储或服务异常 | 修复后 | 核对账面结果，再决定是否重试一次 |

## 权限与安全

预算管理入口复用本机来源检查。浏览器仅支持 HTTP、HTTPS 或 Tauri 的本机前端，命令行可省略 `Origin`。该边界不能区分同机不同用户。账目只记录活动标识和计量依据，不返回请求正文、模型输出、密钥或项目路径。

只有当前任务的人工确认入口可批准追加。本机来源边界没有独立操作员鉴权，不提供跨用户审批隔离。批准不授予新工具权限，也不会解除紧停。客户端不能提交收费、结算、未知费用豁免或价格表。缺少可信金额上界时严格模式会暂停。不能核实的算力、设备、磁盘总占用或存储费用限额均会被拒绝。

## 行为约束

1. 实验与模型请求先登记尝试。任务、主体与全局限额在同一短事务检查，任一拒绝时回滚本次活动、用量与检查点，外部调用尚未发出。首次设置共享限额时补计既往活动。
2. 令牌预留采用所选模型的上下文窗口加最大输出令牌。已报告的实际用量按尝试 ID 结算一次，失败但有用量回执时也保留。用量不明时按原上界占用，无法确定上界时阻断新的受限请求。
3. 在途或未知尝试跨周期继续占用。已核实尝试归到开始时所在周期。闲置额度不结转。等待不占本地并发槽，终止本地调用不能证明外部系统未发生费用。
4. 任务单项调整会使原执行计划失效，保留目标、证据和累计成本。下次继续时按新余额筛选候选。共享上限可在其他任务运行时调整，已登记的未知用量及在途预留不会被清零。
5. 批准须匹配当前任务版本、原任务和原审批 ID，调整共享限额还须匹配共享版本。重启后旧审批失效。审批前版本变化时，可先拒绝并重新申请。拒绝不会恢复执行。
6. 活跃时长按单次推理 120000 毫秒、单次作业 1800000 毫秒的超时上限保守预留。实际用时按本机活动启动和终态回执时间之差结算。包含活动内等待、清理和计时器回调延迟，超出预留时保留实际值。不能核实时按原上界占用。任务等待触发、等待审批和暂停期间无新的活动计时。并发作业分别累计，不代表 CPU 时间或供应商计费时长。
7. 文件写入在作业启动前一次预留整批上界，按逐项回读结果结算。已确认未提交的失败项和后续未执行项释放预留。未知项保留占用。只对 `write_file` 正文和只读文件步骤提供可靠上界。命令、补丁和未登记上界的活动遇到写入限制时阻止提交。写入量不会因覆盖同一文件或删除产物而抵扣。
8. 任务版本随业务进度变化，共享配置版本仅随限额操作变化。计数由调用时的周期和已提交活动决定，调用方应禁用缓存。超时或断连后先 GET 核对已提交版本。

```mermaid
sequenceDiagram
  participant U as 工程师
  participant T as 原任务
  participant B as 预算账本
  U->>T: 申请一项新上限并提交当前版本
  T-->>U: pending 和原限额
  U->>T: 按原审批 ID 确认或拒绝
  alt 确认且版本匹配
    T->>B: 按原范围核对上限并记录变更
    B-->>T: 原消耗和预留继续有效
    T-->>U: 确认成功，等待人工继续
  else 拒绝或申请过期
    T-->>U: 不增额，按需重新申请
  end
```

## 调用示例

以下示例在可信本机工作台的科研任务暂停后使用。`taskId` 取自已有任务。先读取版本，再将后续决策上限减半。

```js
const route = "/api/runtime/tasks/" + encodeURIComponent(taskId) + "/budget"
const before = await fetch(route, { cache: "no-store" }).then(r => r.json())
const reply = await fetch(route, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    action: "reduce",
    expectedVersion: before.version,
    decisionBudget: before.decision.limit / 2
  })
}).then(r => r.json())
console.log(reply.decision ?? reply.error)
```

当初始上限为 1、已用 0.3 时，成功响应的 `decision` 字段如下。

```json
{"limit":0.5,"spent":0.3,"remaining":0.2,"basis":"estimate"}
```

重复使用下调前的版本返回 HTTP 409。

```json
{"error":{"code":"budget_conflict","message":"请暂停任务，核对当前额度和审批版本","retryable":false}}
```

当前请求上限为 1 且任务版本为 8 时，可向任务预算入口提交以下申请。审批时须另取实际返回的 `pending.requestId`，在原任务的审批入口明确选择批准或拒绝。

```json
{"action":"requestIncrease","field":"requests","limit":2,"expectedVersion":8}
```

申请追加原主体的共享请求上限时，还须提供当前共享配置版本。

```json
{"action":"requestIncrease","field":"requests","limit":3,"expectedVersion":8,"scope":"agent","scopeVersion":1}
```

## 兼容性与变更记录

原科研任务可继续只传 `decisionBudget`。未设置单独限额时仍受有效共享范围约束。调用方应忽略新增可选字段。暂无废弃计划。

| 日期 | 版本 | 变更类型 | 内容 | 迁移说明 |
| --- | --- | --- | --- | --- |
| 2026-12-17 | 0.1.0 | 兼容 | 新增额度调整审批、共享余额、活跃时长与可核验的写入量 | 原调用可继续使用，未知项保持保守占用 |
| 2026-12-17 | 0.1.0 | 兼容 | 增加科研活动用量查询、决策下调及跨任务限额 | 旧调用无需修改 |
