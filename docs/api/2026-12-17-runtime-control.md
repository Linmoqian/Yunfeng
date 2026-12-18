# 本机任务控制、紧停与人工接管

## 接口元信息

| 项目 | 内容 |
| --- | --- |
| 接口标识 | `POST /api/runtime/control` |
| 用途 | 停止本机任务新增动作，核对在途操作，按原控制标识归还 |
| 调用方 | 本机工作台和受信适配器 |
| 提供方 | Yunfeng Server |
| 环境与 Base URL | 本机服务回环端口，前缀 `/api` |
| 认证方式 | 沿用本机运行时来源检查 |
| 请求与响应 Content-Type | `application/json`，UTF-8 |
| 稳定性 | 实验性 |
| 引入版本 | 应用 0.1.0，2026-12-17 |
| 维护方 | 任务与运行时模块 |

## 请求

| 字段 | 位置 | 类型 | 必填 | 默认值 | 约束 | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| `action` | body | string | 是 | — | 见下表 | 一次执行一个操作 |
| `scope` | body | string | 是 | — | `global`、`agent`、`task`、`activity` | 本机全局、主体、单任务、单活动 |
| `agentId` | body | string | 仅 agent | — | 1–128 个字母、数字、点、冒号、下划线或连字符 | 主体标识，默认主体为 `local` |
| `taskId` | body | string | 仅 task 和 activity | — | 同上 | 已有任务标识 |
| `activityId` | body | string | 仅 activity | — | 同上，须属于当前任务 | 活动标识，停止时须仍在运行 |
| `expectedVersion` | body | integer | task 和 activity 写入时 | — | 最新 `task.runtime.version` | 紧停可省略，提供时仍须匹配 |
| `controlId` | body | string | 仅 resume 和 return | — | 当前生效的 `control.id` | 防止迟到操作错误解除新控制 |

| action | 作用 |
| --- | --- |
| `inspect` | 查询控制及在途回执，不推进任务，不发送版本 |
| `pause`、`disable`、`emergency` | 请求暂停、停用或紧停，由 `resume` 解除 |
| `takeover` | 请求人工接管，仅由 `return` 归还 |
| `cancel` | 取消当前范围内尚未结束的任务，保留任务记录，不计为自动达标 |
| `resume`、`return` | 核验相同范围、当前控制标识和适用版本后解除 |

禁止混传不同范围的字段。例如全局操作不能同时指定某个 `taskId`。任务查询会优先返回当前生效的全局或主体控制，解除时应按响应所示的实际范围提交。

## 响应

成功返回 HTTP 200。首次停止响应表示已登记请求，后续按相同范围使用 `inspect` 核对。尚未发生控制时仅有 `{"inFlight":[]}`。

| 字段 | 类型 | 必定返回 | 约束 | 说明 |
| --- | --- | --- | --- | --- |
| `control` | object | 否 | 当前或最近一次控制 | 对应请求的状态摘要 |
| `control.id` | string | 有控制时 | UUID | 本次控制标识 |
| `control.scope`、`control.action` | string | 有控制时 | 请求中的停止范围及原操作 | 解除后仍保留原操作 |
| `control.agentId`、`control.taskId`、`control.activityId` | string | 否 | 取决于原范围 | 原始对象标识 |
| `control.requestedAt` | string | 有控制时 | ISO 8601 UTC，毫秒 | 服务登记请求的时间 |
| `control.endedAt` | string | 否 | ISO 8601 UTC，毫秒 | 控制解除或批量取消处理结束的时间 |
| `control.status` | string | 有控制时 | `requesting`、`stopped`、`unknown`、`released` | 正在请求停止、确认停止、结果待核对、控制已归还 |
| `control.summary` | string | 有控制时 | 简短说明 | 给工程师的状态提示，程序请读取状态字段 |
| `inFlight` | object[] | 是 | 无已登记的在途活动时为空 | 停止请求发出时的活动及后续核对结果 |
| `inFlight[].taskId`、`inFlight[].activityId` | string | 是 | 不随服务换代改变 | 原任务和活动 |
| `inFlight[].kind` | string | 是 | `model`、`job`、`file`、`notification`、`tool`、`agent`、`hardware`、`remote` | 已登记的动作类别 |
| `inFlight[].status` | string | 是 | `running`、`unknown`、`stopped` | 各活动独立核对，停止不等于成功 |

## 错误码

| 代码 | 含义 | 可重试 | 处理建议 |
| --- | --- | --- | --- |
| 400 `invalid_control` | 操作、范围、标识或字段组合无效 | 修正后 | 只提交该范围允许的字段 |
| 403 | 来源未获允许 | 否 | 使用本机受信客户端 |
| 409 `control_conflict` | 版本、活动、任务、解除方式或控制标识不匹配，或上次停止尚未完成 | 核对后 | 重新查询控制和任务详情，不要按旧标识重试 |
| 409 `control_held` | 其他任务入口尝试在控制期间新增动作 | 解除后 | 保留当前输入，先确认控制状态 |
| 409 `job_review_required` | 原作业的外部结果仍未知 | 人工核对后 | 按[作业恢复](2026-12-17-job-recovery.md)处理 |

## 权限与安全

仅限本机来源。浏览器沿用运行时的 Origin 校验，本机进程可省略 Origin。控制响应不返回项目内容、命令参数或模型输入。控制期间仍可查阅进度、拒绝和中止。已经向外部提交的动作可能产生费用或改变现场，紧停不能保证撤销外部操作。设备和远端是否实际停止，须另查对应回执。

## 行为约束

- 先登记控制并阻止新增自主动作，再请求各业务执行器停止。任务与活动共用原任务的执行边界，停止单活动时会同时暂停依赖它的后续步骤。
- 全局或主体控制阻止同范围内创建新任务。任务级控制不阻断无关任务。多级控制同时生效时，仅解除其中一项不会越过其余限制。
- 同一目标重复提交相同的有效停止请求返回原控制。任务版本已变时先刷新版本。不同的活动、控制或解除方式不可互换。断线后先查询。无额外分页、排序、缓存、限流、自动重试或幂等键参数。
- `requesting` 时不得提前解除。若服务在停止回执到达前退出，下次查询将原控制及未确认的在途动作标为 `unknown`。人工解除后仍保留核对要求，不自动重发未知操作。
- 归还已确认停止的科研任务时先重新观察项目，重新规划并核验权限，保留原轮次上限。个人工作流恢复等待或重新请求确认。开发会话等待人工输入。原本手工暂停的任务不会因全局解除而自动启动。
- 单任务或单活动取消后不能恢复。全局或主体批量取消仅处理当时未结束的任务，处理结束后允许创建新任务。持续禁止新建请使用 `disable` 或 `emergency`。

```mermaid
sequenceDiagram
  participant U as 工作台
  participant S as 本机服务
  participant E as 任务执行器
  U->>S: 请求控制并指定对象
  S->>S: 保存控制和在途活动，阻止新增动作
  S-->>U: requesting、control.id、inFlight
  S->>E: 请求停止
  E-->>S: 当前可核实的结果
  U->>S: inspect
  S-->>U: stopped 或 unknown
  U->>S: 以原控制标识归还
  alt 已停止且无其他控制
    S->>E: 按原任务重新观察或等待输入
  else 结果仍未知
    S-->>U: 保留回执，提示人工核对
  end
```

## 调用示例

向 `POST /api/runtime/control` 发送以下请求可只读查询全局控制。

```json
{"action":"inspect","scope":"global"}
```

一项在途模型请求未收到最终回执时，可能返回以下结果。

```json
{
  "control": {
    "id": "11111111-1111-4111-8111-111111111111",
    "scope": "global",
    "action": "emergency",
    "requestedAt": "2026-12-17T10:00:00.000Z",
    "status": "unknown",
    "summary": "已阻止新增动作，原请求结果未知，请核对外部回执"
  },
  "inFlight": [
    {"taskId":"sample-1","activityId":"sample-action","kind":"model","status":"unknown"}
  ]
}
```

人工核对后，使用实际响应里的 `control.id` 解除本次紧停。

```json
{"action":"resume","scope":"global","controlId":"11111111-1111-4111-8111-111111111111"}
```

## 兼容性与变更记录

2026-12-17 新增本机控制入口。旧任务命令、审批和进度订阅继续可用，受控期间新增动作返回冲突。旧版未登记的外部活动无法补出历史回执。
