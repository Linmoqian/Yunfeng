# 本机团队指派登记与待接单任务查询

## 接口元信息

| 项目 | 内容 |
| --- | --- |
| 接口标识 | `POST /api/tasks` 携带 `assignment` 的本机登记分支 |
| 用途 | 把一次明确指派登记为可追溯、尚未接受的团队任务 |
| 调用方 | 受信任的本机工作台 |
| 提供方 | yunfeng-server |
| 稳定性 | 实验性 |
| 引入版本 | 0.1.0 开发版，RT-01 |
| 维护方 | Server 任务模块 |
| 环境与 Base URL | 本机回环服务，实际地址随工作台配置，见[后端接口](backend-api.md) |
| 认证 | 沿用本地 Server 信任范围，校验浏览器来源。成员和节点标识没有认证效力 |
| 请求与响应类型 | `application/json`，UTF-8 |

## 请求

| 字段 | 位置 | 类型 | 必填 | 默认值 | 约束 | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| cwd | body | string | 是 | — | 已存在、非空的本机项目目录 | 以规范化路径比对原项目 |
| message | body | string | 是 | — | 去掉首尾空白后非空 | 保留完整指派诉求 |
| assignment | body | object | 是 | — | 三个身份字段，可选目标授权 | 缺省沿用原任务创建行为 |
| assignment.assignmentId | body | string | 是 | — | 1 至 128 个字符，以英文字母或数字开头，后续允许字母、数字及 `._:-` | 当前数据目录内的唯一指派号 |
| assignment.memberId | body | string | 是 | — | UUID 字符串 | 目标成员 |
| assignment.nodeId | body | string | 是 | — | UUID 字符串 | 目标成员的托管宿主 |
| assignment.target | body | object | 否 | 无写权限 | 仅[本机用户服务](2026-12-17-runtime-service.md)的已签名请求 | 限定单一副本合并授权，三项子字段须同时指定 |
| assignment.target.path | body | string | 指定目标时 | — | 项目内已有的 UTF-8 文本文件，最大 64 KiB，扩展名为 .txt、.md 或 .csv | 相对路径以正斜杠分段，最多 240 字符。每段最多 96 字符，禁止隐藏目录、链接、硬链接和跨目录引用 |
| assignment.target.baseSha256、resultSha256 | body | string | 指定目标时 | — | 两个不同的 64 位小写十六进制 SHA-256 值 | 原件和获准结果的字节摘要，服务登记时核验原件 |

登记请求只允许上述字段。禁止混用 `mode`、`workflow`、工具列表、会话标识或自报接单状态。已登记的任务可用 `GET /api/tasks/{id}` 查询，路径中的 `id` 必填，取首次响应的 `task.id`。

## 响应

成功返回 HTTP 200。查询沿用[任务快照](backend-api.md#taskstate)及[运行时身份和版本](2026-12-17-agent-runtime.md)，以下字段适用于团队指派。

| 字段 | 类型 | 必定返回 | 约束 | 说明 |
| --- | --- | --- | --- | --- |
| sessionId | string | 仅登记 | 与 `task.sessionId` 一致 | 关联标识，待接受时不创建 Pi 会话 |
| task.id | string | 是 | UUID | 由服务端生成并保留 |
| task.runtime.business | string | 是 | team | 团队任务 |
| task.status | string | 是 | waiting_input | 等待成员接受 |
| task.assignment | object | 是 | 原指派及下列字段 | 不从可变标题推断身份 |
| task.assignment.assignmentId | string | 是 | 原指派号 | 重投去重标识 |
| task.assignment.memberId | string | 是 | 原成员 UUID | 指派目标 |
| task.assignment.nodeId | string | 是 | 原宿主 UUID | 目标宿主 |
| task.assignment.status | string | 是 | pending | 仅登记 |
| task.assignment.message | string | 是 | 原始正文 | 标题修改不影响原诉求 |

`assignment.target` 和服务核验的文件标识只用于本机写入校验。登记响应、任务列表、详情、改名响应和成员接口均省略该授权对象。原指派号、当前执行者、代次、状态和验收回执仍可查询。

`GET /api/tasks/{id}/conversation` 返回 `context.messages` 一条用户消息及对应的 `context.entryIds`。消息标识为任务标识，内容来自原诉求。`GET /api/tasks/{id}/capabilities` 返回 `capabilities`，其中 `model`、`thinkingLevel` 均为空值，`activeTools`、`tools` 均为空数组。

## 错误码

| 代码 | 含义 | 可重试 | 处理建议 |
| --- | --- | --- | --- |
| 400 `invalid_assignment` | 字段组合、标识、项目或诉求无效 | 修正后 | 仅传声明字段，选择已有目录 |
| 400 `bad_request` | 原任务入口拒绝无效模式或不存在的目录 | 修正后 | 检查项目和模式 |
| 403 `service_auth_required` | 本机目标缺少业务签名 | 重新核实后 | 使用已签名的独立用户服务。不携带目标的旧入口保留 |
| 403 | 浏览器来源不在允许范围 | 否 | 使用受信任的本机工作台 |
| 403 `workflow_forbidden` | 尝试以该任务发起 Git 提交或推送 | 否 | 不使用待接单记录修改仓库 |
| 404 `task_not_found` | 查询的任务不存在 | 否 | 检查任务标识 |
| 409 `assignment_conflict` | 指派号已绑定其他成员、宿主、项目或诉求 | 否 | 核对原指派，确需另行指派才使用新标识 |
| 409 `assignment_pending` | 待接单任务收到普通命令 | 否 | 回到任务详情查看状态 |
| 500 `task_create_failed` | 服务无法完成本次登记或确认 | 核对后 | 先读任务列表，再按原指派完整内容重投一次，仍失败则检查服务 |

错误体沿用[后端接口约定](backend-api.md)。任务错误使用 `error.code`、`error.message`、`error.retryable`，来源校验错误使用字符串 `error`。

## 权限与安全

本分支只登记本机意图，不核验远端成员所有权，也不投递远程消息。需要接受指派时，由本人使用[正式委派与接收接口](2026-12-17-runtime-team.md)。浏览器来源限制无法认证非浏览器调用方。任务及原诉求对有权读取该本机任务列表的调用方可见。不得把凭据、密钥或未获准共享的材料写入诉求。

## 行为约束

- 以原指派号去重。重复提交的成员、宿主、规范化项目目录、完整正文和目标授权须与首次登记一致。匹配时复用原任务、会话和运行标识，不增加创建事件。冲突时原记录保留。
- 目标授权只允许核验指定结果。发起人须选隔离写、提供唯一获准副本并指定独立复核人。接收前再次核验签名、权限、文件标识及两个摘要。原件若已更改，保留原件和待合并副本，另行核对。
- 首次登记进入 `waiting_input`，未产生模型请求、工具调用或 Git 操作。显示标题截短或改名不影响原诉求。看板评论与移列不会被解释为接受指派。
- 访问 `POST /api/tasks/{id}/commands` 不能开始、完成或接受该任务。访问 `POST /api/tasks/{id}/git/commit` 或 `POST /api/tasks/{id}/git` 不能修改仓库或启动推送审批。

## 调用示例

从本机工作台向 `POST /api/tasks` 发送以下 JSON。示例使用服务进程的当前目录，成员与宿主为虚构标识。

```json
{
  "cwd": ".",
  "message": "复核已提交的实验报告",
  "assignment": {
    "assignmentId": "review-1",
    "memberId": "00000000-0000-4000-8000-000000000001",
    "nodeId": "00000000-0000-4000-8000-000000000002"
  }
}
```

## 兼容性与变更记录

2026-12-17 增加本机指派登记、只读查询和待接单约束。不带 `assignment` 的开发、科研和个人工作流沿用旧入口。团队成员标识约定见[团队节点契约](2026-10-17-team-node.md)。
