# Agent Runtime 本机信号与一次性等待

## 接口元信息

| 项目 | 内容 |
| --- | --- |
| 接口标识 | `POST /api/runtime/signals`、`GET /api/runtime/metrics`、`POST /api/tasks` 的 `workflow.trigger` |
| 用途 | 向已授权的个人流程交付本地事实，查看等待与执行情况 |
| 调用方 | 本机工作台、受信本地程序与隔离验收工具 |
| 提供方与维护方 | Yunfeng Server 的任务与运行时模块 |
| 类型与环境 | 普通本机 Server，HTTP，`http://127.0.0.1:<已绑定端口>` |
| 认证与格式 | 进程权限及浏览器来源检查，GET 无正文，POST 和响应为 UTF-8 JSON |
| 稳定性与引入版本 | 实验性，应用 `0.1.0`，个人工作流版本 1 |

## 请求

发送信号时只接受下列字段。一个事实表示一个主体在某个项目内对某个对象观察到的一项变化。

| 字段 | 类型 | 必填与默认 | 验证 |
| --- | --- | --- | --- |
| cwd | string | 是 | 项目绝对目录，按真实路径匹配 |
| agentId | string | 否，默认本机主体 | 已登记并绑定当前项目的主体 ID |
| subject、name | string | 是 | 对象与事件名，分别为 1 至 96 个字母、数字、下划线、点、冒号或短横线 |
| version | number | 是 | 同一流内递增的正安全整数 |
| value | number | 否 | 有限数值，供阈值及累积策略使用 |
| expiresAt | string | 否，接收后 24 小时 | 带时区的日期时间 |
| causeId | string | 否，默认新根事件 | 相同项目、主体和对象下仍有效的直接前序 |

创建个人流程时，在原 `workflow` 内提供 `trigger`。信号触发要求 `kind=signal`、`subject`、`names`、`match`。名称数组含 1 至 16 个不同标识。匹配方式 `all` 等齐全部，`any` 取最早命中，`sequence` 按接收顺序匹配。可指定带时区的 `deadline` 和竞争组标识 `group`。匹配成功只执行该流程一次。

单一事件名可额外提供 `policy`。六种策略均可用非负安全整数 `afterVersion` 排除已处理的版本，未指定时从零开始。逐版续订由调用方用新等待携带确认过的版本。

| kind | 附加参数 | 唤醒条件 |
| --- | --- | --- |
| latest | 无 | 当前有效版本中取最新一份 |
| each | 无 | 游标后的首份有效事实 |
| batch | count | 收集 1 至 128 个不同版本，满足指定正整数个数后一起领取 |
| debounce | quietMs | 最后一个新版本后静默 1 至 86,400,000 毫秒，重投不续期 |
| threshold | minimum | 首个达到下限的有限数值 |
| accumulate | minimum | 最近 128 个有效正增量按接收顺序累加至正下限，取达到时的前缀 |

定时触发保留 `kind=time` 和带时区的 `at`。可选的 `missed` 是含 `kind` 的对象。若登记时或恢复时已过期，`skip` 跳过，`coalesce` 补一次，`catchup` 只在正整数 `maxDelayMs` 毫秒内补一次，`review` 等人工继续。使用 `verify` 需提供项目内相对 `path` 及 UTF-8 文本的 64 位小写十六进制 `sha256`。核对一致方可补跑，不可读或变化转人工。未来时点按原计划运行。

## 响应

成功接收返回 200 和 `eventId`、`name`、`version`、`status`、`source`、`rootId`、`hops`、`duplicate` 及已提供的来源、有效期、值。处置状态为 `received`、`expired` 或 `rejected`。后两种返回 `reason` 并保留回执，不执行流程。相同重试返回同一回执并标记 `duplicate=true`。

通过 `GET /api/tasks/:id` 查 `task.workflow.trigger`，依次可见等待 `pending`、已领取 `processing` 和处理结束 `handled`，也可见暂停 `deferred`、到期 `expired` 或停用 `cancelled`。领取时记录 `eventIds`。执行是否通过取决于任务终态与步骤证据。

`GET /api/runtime/metrics` 返回当前进程观察的个人流程等待数 `waits`、已载入任务中运行态数量 `active`、科研模型活动数 `modelAttempts`、共享监听目录数 `watchedDirectories`，以及字节计的 V8 `heapUsed` 和进程 `rss`。活动数来自现存任务，不能用它估算供应商计费。

## 错误码

| HTTP | 原因 | 处理 |
| --- | --- | --- |
| 400 | 标识、值、策略、项目或范围非法，工作流无效或触发器已满 | 核对参数、项目与容量 |
| 403 | 浏览器来源不受信或主体不属于项目 | 使用本机可信入口并核对主体 |
| 409 | 同一版本改变值、原因、显式过期时间，或命令和任务状态冲突 | 回读原事实，实际新事实应使用新版本 |

## 权限与安全

只允许本机受信程序和本机工作台来源。信号体不能携带指令、审批、步骤、项目内容或内部执行状态。接收信号不额外授予读写权。文件核验沿用原项目路径、敏感文件、链接与大小限制。该接口不接受远程节点自报身份。

## 行为约束

- 项目、主体、对象和名称共同隔离版本。过期、较旧版本、无效前序、同名回声和超过八跳的事件均留有处置原因。相同组内一个事件只能被一项等待领取，多组分别确认。独立等待可观察同一有效事实。
- 工作台对自动工作流调用 `POST /api/tasks/:id/commands`，请求 `{"type":"getQueue"}` 返回 `{"ok":true,"result":{"steering":[],"followUp":[]}}`，不改变任务或唤醒条件。清空消息等会话写命令返回 409 与 `workflow_conflict`。
- 有效事实可以早于登记。截止后新到的事实不补救原等待。暂停时不自动唤醒，`resumeWorkflow` 重新检查，`disableWorkflow` 解除绑定。人工复核中的一次性计划须显式继续。
- 最多同时绑定 4,096 个信号等待，原有其他绑定上限 64。到期共用一个最近期限时钟。科研与个人流程共用同目录的系统监听，保持各自的读取范围，写入静默 150 毫秒后按内容复查。旧个人文件规则重启时重建基线。
- 本机信号回执与[任务检查点投递](2026-12-17-runtime-delivery.md)各自记录，后者可对不同消费者独立领取、确认和重投。

## 调用示例

在本机工作台控制台使用当前项目的绝对路径替换示例目录。先登记，再发送事实。也可在有效期内按相反顺序调用。

```js
const cwd = "C:/workspace/demo";
const post = (path, body) => fetch("/api/" + path, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
}).then(response => response.json());
const { task } = await post("tasks", { cwd, workflow: {
  version: 1, required: ["note"],
  trigger: { kind: "signal", subject: "dataset", names: ["verified"], match: "all" },
  steps: [{ id: "note", action: "notify", message: "数据已核对" }],
} });
await post("runtime/signals", { cwd, subject: "dataset", name: "verified", version: 1 });
await fetch("/api/tasks/" + task.id).then(response => response.json());
```

## 兼容性与变更记录

2026-12-17 增加本机事实、定时补跑、共享文件观察和计数。省略 `missed` 的原定时规则仍跳过已错过的时点。创建任务与任务写操作使用相同的本机来源检查。旧流程和已确认回执保持原有身份。
