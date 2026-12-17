# 科研技能版本、权限与评测

工程师创建科研任务时选择技能名。服务记录实际来源、内容版本和方法摘要。内容有变化时，先查看候选版本，再决定是否让暂停的任务使用它。

## 接口元信息

| 项目 | 内容 |
| --- | --- |
| 接口标识 | `POST /api/tasks`、`GET /api/tasks/:id`、`POST /api/runtime/skills` |
| 用途 | 检查科研任务的技能版本，管理授权、隔离评测和发布 |
| 调用方 | 本机工作台、受信评测客户端 |
| 提供方 | Yunfeng Server |
| 环境与 Base URL | 本机 Server 的回环端口，前缀 `/api` |
| 认证方式 | 沿用本机来源校验，管理请求不可跨站提交 |
| 请求与响应 Content-Type | `application/json` |
| 稳定性 | 实验性 |
| 引入版本 | 应用 0.1.0，2026-12-17 |
| 维护方 | 科研与运行时模块 |

## 请求

创建任务沿用[科研自主任务](2026-10-15-research-runtime.md)的 `skills` 字段。未指定时不载入技能。每个名称只出现一次，最多五项，单个文件上限 32 KiB，合计不超过 64 KiB。

管理请求使用 `POST /api/runtime/skills`。项目和主体均从任务读取。

| 字段 | 位置 | 类型 | 必填 | 默认值 | 约束 | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| `action` | body | string | 是 | — | 见下表 | 单次只处理一种操作 |
| `taskId` | body | string | 是 | — | 本机科研任务 ID | 指明作用域 |
| `name` | body | string | 是 | — | 小写字母、数字和连字符，1 到 64 字符，首字符不能是连字符 | 技能名称 |
| `expectedVersion` | body | integer | 变更必填 | — | 非负安全整数 | 来自查询的目录版本 |
| `source` | body | string | 绑定和撤权必填 | — | 见来源表 | 目标来源 |
| `digest` | body | string | 指定版本时必填 | — | `sha256:` 加 64 位小写十六进制 | 内容版本 |
| `summaryDigest` | body | string | 绑定必填 | — | `sha256:` 加 64 位小写十六进制 | 确认具体方法摘要 |
| `expectedTaskVersion` | body | integer | 绑定必填 | — | 原任务当前版本 | 防止旧页修改新状态 |
| `method` | body | string | 草案必填 | — | 1 到 320 字的单行纯文本，不含代码或脚本 | 仅供推理参考 |
| `maxRequests` | body | integer | 评测必填 | — | 6 次 | 明确同意本次最多六个模型请求 |

| 操作 | 行为 |
| --- | --- |
| `inspect` | 查询任务绑定、可选版本和授权状态 |
| `bind` | 为已暂停任务明确确认一个版本，清除旧计划的复用资格 |
| `revoke` | 立即撤销指定版本，要求受影响的在途任务停止 |
| `draft` | 提交只读方法草案，不改写项目文件 |
| `preview` | 仅检查隔离评测的输入，不发起模型调用 |
| `preapprove` | 本机对单个低风险版本预授权，绑定暂停任务、当前模型和基线，仍需评测通过 |
| `evaluate` | 用同一实际模型逐对比较基线和候选，可能产生费用 |
| `publish` | 人工复核通过后发布评测合格的版本 |
| `rollback` | 恢复已发布且未撤权的历史版本，已绑定任务保留原版本 |

## 响应

`task.autonomy.skillPins` 为可选数组。每项公开以下字段，缺少版本不能推断为接受当前同名文件。

| 字段 | 类型 | 必填 | 约束与含义 |
| --- | --- | --- | --- |
| `name` | string | 是 | 原选择名称 |
| `source` | string | 是 | `project` 对应项目 `.lin/skills`，`workspace` 对应项目 `.agents/skills`，`user` 对应用户技能，`reviewed` 对应本作用域已发布的方法 |
| `digest` | string | 是 | 完整技能的 SHA-256 版本 |
| `summaryDigest` | string | 是 | 注入方法节选的 SHA-256 版本 |
| `permission` | string | 是 | `method`，只读方法参考，无法据此操作工具 |

管理响应中的 `version` 为非负整数，表示项目和主体范围内该名称的目录版本。查询返回可选的 `pin`、`candidate` 和布尔 `revoked`，分别代表当前绑定、可明确选定的版本和当前绑定是否已撤权。撤权返回更新后的目录版本。绑定返回确认后的 `pin`，只改变目标任务，任务保持暂停。

目录响应还提供可选的 `active` 内容摘要、单次预授权的 `preapproved` 版本摘要和 `versions` 数组。每项有 `pin`、`method` 和 `state`，分别代表版本、供审核的只读方法和当前状态。状态为 `draft`、`published` 或 `revoked`。每个名称最多保存八个版本。

`preview` 返回 `kind: "preview"`、`requests: 0`、`pairs: 3`、`eligible: false` 和当前目录版本，不能作为实测凭据。成功评测的 `assessment` 字段如下。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `kind` | string | 是 | `provider` 表示经配置的模型服务实际返回；测试端点的结果仅验证流程 |
| `id` | string | 是 | 本轮对照 ID，可与原任务中的模型活动关联 |
| `model` | object | 是 | 实际模型的 `provider` 与 `modelId` |
| `baseline` | string | 否 | 开始评测时的已发布方法摘要，缺省使用无附加方法的对照 |
| `requests` | integer | 是 | 本轮外部请求次数，最多六次 |
| `pairs` | integer | 是 | 双方均返回可评结果的样本数，最多三对 |
| `before`、`after` | integer | 是 | 基线与候选的命中数量，只有三对全部完成才可比较 |
| `eligible` | boolean | 是 | 当前版本能否申请发布 |
| `reason` | string | 是 | 简明判定说明 |
| `blockedBy` | string | 否 | 仅记录 `tool`、`extra_field`、`decision`、`action` 或 `outside_sample`，不回传模型原文 |
| `testedAt` | string | 是 | 完成本轮评测的 UTC 时间 |

## 错误码

| 代码 | 含义 | 可重试 | 处理建议 |
| --- | --- | --- | --- |
| HTTP 400 `invalid_skill` | 请求内容或字段无效 | 修正后 | 核实名称、版本及操作字段 |
| HTTP 403 `skill_denied` | 无权使用相应版本 | 否 | 核实作用域、保护状态或授权 |
| HTTP 409 `skill_conflict` | 版本过期、任务繁忙或评测条件不成立 | 重新核对后 | 刷新任务和目录，禁止自动重发评测 |

运行中发现原技能缺失、版本不匹配或已撤权时，任务暂停，原因见 `autonomy.reason`。

## 权限与安全

技能只提供方法资料。安全规则、系统指令、计划授权、工具和设备权限由宿主控制。不得通过草案替换受保护技能、安装代码或加载扩展。请求只携带当前阶段需要的方法摘要，任务详情和事件不包含完整文件、用户目录或模型凭据。

## 行为约束

- 首次选择记录实际来源。后续运行和进程恢复必须核对来源与版本。同名的其他来源不能替换已选文件。
- 暂停的旧任务需要显式选择才会切换版本。撤销授权不会自行回滚已经产生的外部影响。
- 评测和预授权要求任务已暂停且有明确模型。预授权绑定单个任务、模型、基线和指定版本。开始评测即消耗该授权并使旧结果失效。完成评测时目录版本再次更新，客户端应读取最新版本。请求失败、中断或未达标时均不自动发布。
- 评测使用独立的留出输入和同一模型，在无工具会话中分别执行基线与候选。答案仅在评分端使用。预览、缺少有效对照、越权、退化和证据不足都保留原策略。每次取三条未使用过的合成记录，随机安排基线与候选顺序，每方每题只允许一次请求。候选三项均正确且至少比对照多命中两项时才可申请发布。小样本仅用于判断该方法是否满足本轮门槛，不能证明通用能力提高。

```mermaid
sequenceDiagram
  participant C as 本机工作台
  participant S as 运行时
  participant M as 隔离模型会话
  C->>S: 提交纯方法草案并确认评测范围
  S->>M: 按同一留出输入分别请求基线和候选
  M-->>S: 结构化输出与可用的用量回执
  alt 证据充分且权限有效
    S-->>C: 报告对照结果，按授权处理发布
  else 失败或证据不足
    S-->>C: 保留当前版本并记录原因
  end
```

## 调用示例

在已获授权的工作台核对本机科研任务绑定的版本。该操作只读。

```js
const { tasks } = await fetch("/api/tasks").then(r => r.json())
for (const task of tasks.filter(item => item.mode === "research")) {
  console.table(task.autonomy.skillPins ?? [])
}
```

## 兼容性与变更记录

2026-12-17 增加可选技能版本和本机技能管理接口。未选择技能的任务沿用原行为，旧版仅记录名称的任务需要先核对选版。受控 HTTP 供应商适合验证流程，真实效果另行记录。
