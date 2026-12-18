# 科研任务的数据用途、自治等级与审批

工程师可以限制任务读取、处理和使用资料的范围。核准实验计划前，先核对实际工具、目标、提交内容和风险。授权后，运行时还会检查现场有无变化。

## 接口元信息

| 项目 | 内容 |
| --- | --- |
| 接口标识 | `POST /api/tasks`、`GET /api/tasks/:id`、`GET /api/tasks/:id/interventions`、`POST /api/tasks/:id/interventions/:requestId`、`POST /api/runtime/authority` |
| 用途 | 创建受限任务，核对计划和对象，接受或拒绝实验动作 |
| 调用方 | 本机科研工作台及受信适配器 |
| 提供方 | Yunfeng Server |
| 环境与 Base URL | 本机服务的回环端口，路径前缀 `/api` |
| 认证方式 | 沿用任务来源及命令校验，管理请求仅限本机 |
| 请求与响应 Content-Type | `application/json` |
| 稳定性 | 实验性 |
| 引入版本 | 应用 0.1.0，2026-12-17 |
| 维护方 | 科研与运行时模块 |

## 请求

创建任务沿用[科研自主任务](2026-10-15-research-runtime.md)的 `mode: "research"`、`cwd`、`model` 和 `permissions`。以下字段仅适用于科研任务。

| 字段 | 位置 | 类型 | 必填 | 默认值 | 约束 | 含义 |
| --- | --- | --- | --- | --- | --- | --- |
| `authority` | body | object | 否 | 兼容原权限清单 | 仅接收下列两个子字段 | 自治和数据用途上限 |
| `authority.level` | body | string | 指定 authority 时必填 | — | `L0` 到 `L5` | 自治级别 |
| `authority.uses` | body | string[] | 指定 authority 时必填 | — | 下表中的值，禁止重复 | 允许的数据用途 |

| 用途 | 裁定范围 |
| --- | --- |
| `read` | 读取项目事实 |
| `process` | 在本机处理事实 |
| `persist` | 保存观察检查点和本机实验结果 |
| `model` | 将必要的上下文提交给已选模型，包括手动图分析 |
| `share` | 向文献检索服务提交查询 |
| `export` | 将数据写到项目实验目录之外，不能突破项目边界 |
| `publish` | 把报告中的字段发布到科研组件 |

显式设置 `authority` 时，本机观察需要同时具备 `read`、`process` 和 `persist`。模型外发另行检查。即便模型运行在同一台机器，模型服务也属于单独的使用范围。

`POST /api/tasks/:id/interventions/:requestId` 使用原任务的当前审批标识。任务和审批必须同时匹配。

| 字段 | 位置 | 类型 | 必填 | 默认值 | 约束 | 含义 |
| --- | --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | 原任务标识 | 作用域 |
| `requestId` | path | string | 是 | — | 仍在等待的确认请求 | 单次操作 |
| `decision` | body | string | 是 | — | `approve` 或 `reject` | 确认或拒绝 |
| `trust` | body | object | 否 | 仅批准当前计划一次 | 仅批准时可带，不允许其他字段 | 允许在相同范围内复用 |
| `trust.digest` | body | string | 指定 trust 时必填 | — | `approvalScope.digest` | 工程师核实过的范围摘要 |
| `trust.maxUses` | body | integer | 指定 trust 时必填 | — | 1–1000 次 | 含本次在内的使用上限 |
| `trust.expiresAt` | body | string | 指定 trust 时必填 | — | 带毫秒和 `Z` 的 ISO 8601 UTC 时间 | 必须在未来 |

`POST /api/runtime/authority` 撤销指定任务上的当前信任。由于旧页面可能仍停留在上次审批，服务同时核对授权标识和任务版本。

| 字段 | 位置 | 类型 | 必填 | 默认值 | 约束 | 含义 |
| --- | --- | --- | --- | --- | --- | --- |
| `action` | body | string | 是 | — | `revoke` | 立即撤权 |
| `taskId` | body | string | 是 | — | 目标科研任务 | 从任务详情读取 |
| `trustId` | body | string | 是 | — | 尚未撤销的 `authority.trust.id` | 指定要撤销的信任 |
| `expectedVersion` | body | integer | 是 | — | 当前 `task.runtime.version` | 防止旧请求影响新状态 |

## 响应

科研任务详情与 `task_updated` 的 `task.autonomy` 提供下列表项。审批确认成功返回 `{ "ok": true }`。它表示本次确认已登记，作业结果仍以工具回执和真实验收为准。撤权成功返回 `revokedAt` 和 `version`，分别是 UTC 时间和任务版本。

| 字段 | 类型 | 必填 | 含义 |
| --- | --- | --- | --- |
| `authority` | object | 否 | 创建时选定的等级和用途 |
| `approvalId` | string | 否 | 当前有效的待批请求，未提供时不可使用旧范围再次确认 |
| `approvalScope` | object | 否 | 最近一次审批所涉及的范围。是否待批以 `approvalId` 为准 |
| `approvalScope.digest` | string | 是 | `sha256:` 前缀的范围摘要，包含任务、主体、版本、实际计划与文件摘要 |
| `approvalScope.batchKey` | string | 否 | 已绑定文件对象的 R0 至 R2 请求可按同主体、项目、用途、权限和操作内容分组。仅作同范围提示，每一项仍独立核对请求号和授权摘要 |
| `approvalScope.risk` | string | 是 | `R0` 到 `R4`，以本轮最高风险为准 |
| `approvalScope.planVersion` | integer | 否 | 本次计划所属轮次 |
| `approvalScope.objects` | object[] | 是 | `path` 为项目内规范化相对路径，`content` 为文件 SHA-256 或 `absent` |
| `approvalScope.requested` | object | 否 | 工程师授予且等待首次执行复核的 `trust`，尚未生效 |
| `authority.trust` | object | 否 | 已登记的任务信任，使用下表核对是否仍有效 |

| 信任字段 | 类型 | 必填 | 含义 |
| --- | --- | --- | --- |
| `id`、`taskId`、`subject` | string | 是 | 本次信任、原任务和执行主体标识 |
| `purposes` | string[] | 是 | 对应的用途上限 |
| `scope` | object | 是 | 获准的原计划范围，结构同 `approvalScope` |
| `maxUses`、`used` | integer | 是 | 执行上限和已预留的次数 |
| `jobId` | string | 是 | 最近一次实际消耗授权的作业标识 |
| `expiresAt`、`revokedAt` | string | 到期时间必填 | UTC 失效时间与主动撤权时间 |

## 错误码

| 状态与代码 | 原因 | 是否可重试 | 处理建议 |
| --- | --- | --- | --- |
| 400 `bad_request` | 自治或用途无效 | 修正后 | 核实观察需要的范围 |
| 400 `invalid_authority` | 撤权请求结构无效 | 修正后 | 只传指定字段 |
| 404 `intervention_not_found` | 单次请求不属于当前任务或已失效 | 否 | 刷新当前审批 |
| 409 `invalid_approval` | 任务信任目标、期限、风险或次数不符 | 否 | 重新核对，不能自动降级成一次批准 |
| 409 `authority_conflict` | 撤权目标、版本或标识不匹配 | 否 | 读取当前任务和授权版本 |

## 权限与安全

| 等级 | 允许的科研行为 |
| --- | --- |
| L0 | 本机观察，等待事实变化。不发起模型请求或规划 |
| L1 | 记录建议，保留计划，停止在执行前 |
| L2 | 每次执行都要确认，原命令或写入清单也不能免批 |
| L3 | 执行原清单允许的有界动作，允许申请合格的任务信任 |
| L4 | 在上述边界内按事件持续推进，仍受任务预算和风险限制 |
| L5 | 受托执行仍受本任务原范围约束。跨主体委派另走团队授权，不会直接获得其他主体的权利 |

| 风险 | 判定 |
| --- | --- |
| R0 | 项目文件读取 |
| R1 | 本机视界、组件聚焦和展示，发布报告单独核验用途 |
| R2 | 文件写入和精确修改 |
| R3 | 普通命令或提交文献查询，显式权限下仅接受单独一次确认 |
| R4 | 硬件清单和远程推送。硬件需要独立确认，远程推送转交专用审批流程 |

在显式权限下，普通命令无法提供独立的共享、导出和发布隔离，缺少任一用途时只能改用受控工具。风险来自实际工具和参数。模型提供的说明不能降低风险。审批会核验项目内工具目标以及命令中可识别的脚本文件。执行前再次核对项目路径、观察事实、文件内容和版本。此检查不提供跨外部进程的文件锁，也不保证任意程序的传递依赖保持不变。

## 行为约束

- 审批只属于原任务和当前请求。单次批准只允许一个作业。进程恢复后，待批请求和未使用的单次批准均须重新申请。
- 任务信任限显式 L3 及以上、R0 至 R2，补交、风险重做或报告恢复不得使用。仅在同一任务、执行主体、用途、目标修订、模型、技能、计划和实际对象仍匹配时延续。
- 在预留作业时扣减授权次数，结果失败或未知也保留本次记录。审批排队期间变化、版本不合、超过次数或失效均无法沿用。一个任务最多保留一份当前任务信任。
- 撤权先阻止后续使用。若作业正使用这份授权，运行时同时请求停止。已完成的外部影响不会自动撤回。拒绝一次审批只暂停该计划，保留研究目标、其他任务和历史证据。

```mermaid
sequenceDiagram
  participant W as 科研工作台
  participant S as 科研服务
  participant J as 项目作业
  S-->>W: 提交实际对象、计划、风险和授权范围
  W->>S: 按任务和请求确认，或拒绝并保留目标
  S->>S: 核对现场、权限、期限和剩余次数
  alt 通过
    S->>S: 保存作业身份与授权用量
    S->>J: 按已核对计划提交
    J-->>S: 返回实际结果
  else 不符
    S-->>W: 暂停并说明替代办法
  end
```

## 调用示例

在已获授权的本机工作台查看待批计划的风险和范围。下例只读取数据。

```js
const { tasks } = await fetch("/api/tasks").then(response => response.json())
for (const { id, autonomy } of tasks) {
  if (autonomy?.approvalId) console.log(id, autonomy.approvalId, autonomy.approvalScope)
}
```

## 兼容性与变更记录

2026-12-17 增加显式自治等级、用途检查、审批范围与任务信任。未提供 `authority` 的旧调用沿用原精确命令和写入清单，不能申请新的任务信任。所有新单次审批均会在执行前复核目标内容。
