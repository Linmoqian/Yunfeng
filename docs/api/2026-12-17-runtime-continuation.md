# 达标后的探索和维护

## 接口元信息

本机工作台通过 `POST /api/tasks` 在创建科研任务时声明后续权利。通过 `GET /api/tasks/:id` 和原有 SSE 读取结果，通过 `POST /api/runtime/goals` 操作。基础任务仍遵循[目标验收](2026-12-17-runtime-acceptance.md)。并行方案另见[分支批次](2026-12-17-runtime-branches.md)。

## 请求

`continuation` 是可选对象。省略时目标验收后结束。只接受下表字段，运行期限和单次额度都要显式设置。

| 字段 | 类型 | 取值与作用 |
| --- | --- | --- |
| `mode` | string | `suggest` 保存候选，`explore` 在原目标独立通过后自动执行，`maintain` 监测同一输入的报告偏差 |
| `directory` | string | 建议和探索必填，须在获准写入目录下单设子目录。维护不传，使用已登记报告 |
| `maxRuns` | number | 1 到 100 的整数，整个授权范围内最多产生的后续运行数 |
| `expiresAt` | string | 未来的可解析时间，推荐带时区的 ISO 8601 值 |
| `perRun` | object | `maxCycles`、`requests`、`experiments` 均为 1 到 1000 的整数。`decisionBudget` 为大于 0 且至多 1000 的有限数 |

操作目标时只需 `taskId`、`expectedVersion`（当前任务的 `runtime.version`）和 `action`。激活候选用 `activate`。在原始任务操作持续授权用 `pause`、`resume` 或 `stop`。原有 `confirm` 仍单独传入工程师核准的验收条件。

## 响应

- 成功激活返回 `{ ok: true, taskId }`，其中 `taskId` 是子任务 ID。控制命令返回 `{ ok: true, status }`。状态为 `active`、`paused` 或 `stopped`。
- `autonomy.suggestion` 保存候选目标、价值、预计决策成本、验收条件、来源文件、作业 ID 和时间。越界原因见 `reason`，创建成功后见 `activatedTaskId`。未提出候选时省略。
- 子任务的 `autonomy.origin` 记录来源类型、根任务、直接父任务、序号和去重标识。每次运行都有自己的验收和账本。维护根任务的 `autonomy.continuation.runs` 按序汇总任务 ID、触发偏差的摘要、状态和已用决策成本。尚无运行时可省略。

## 错误码

| HTTP | 代码 | 处理方式 |
| --- | --- | --- |
| 400 | `bad_request` | 检查模式、授权、目录、期限和额度 |
| 404 | 任务不存在 | 重新读取任务列表，确认服务和项目 |
| 409 | `goal_changed` | 重新读取目标、证据和版本，停止后不能恢复 |
| 409 | `goal_bound`、`goal_inactive` | 后续任务不能单独换目标、换模型或越过根授权继续 |
| 409 | `budget_conflict` | 后续任务不能另行扩额 |

## 权限与安全

自动探索与维护要求 L4 或 L5。维护还须绑定已确认的 `acceptance`，报告限获准的 `.lin/experiments/` 路径。探索只写按序号新建的专属目录，已存在时保留原件并阻止启动。不得通过批准一次越界计划绕过目录或扩大用途。子任务保留项目和 Agent，执行范围不含普通命令、设备、发布和对外分享。

## 行为约束

1. 只在原目标完成独立核验时征集候选。建议权不自动启动。终止、未达标、超过次数或期限不得派生运行。重启按来源身份关联已有子任务，原目标的历史验收保留。
2. 维护先监听再回读，只处理同一输入的可核实偏差。重复通知合并，在途子任务尚未结束时不另起修复。原始输入、基线、报告和可选输出在交付前再次核对，变化则停下。一次修复只在末步写一份已登记报告。对其他程序在系统写入瞬间的并发替换没有跨进程原子保证。
3. 暂停后可恢复监测，停止后不能复用原授权。已经暂停的子任务保留自身的人工核对步骤。授权期满或用尽次数后不再发起新运行。职责是否开启与单次运行是否通过分别查看。

## 调用示例

以下对象可作为创建请求的 `continuation` 字段。一次显式激活只会使用独立子目录 `.lin/experiments/next/1`。

```js
const continuation = {
  mode: "suggest", directory: ".lin/experiments/next", maxRuns: 1,
  expiresAt: new Date(Date.now() + 3600000).toISOString(),
  perRun: { maxCycles: 4, requests: 6, experiments: 2, decisionBudget: 1 }
}
```

工程师核对候选和开销后，以原任务当前 ID 和版本提交 `{ action: "activate", taskId, expectedVersion }`。若收到版本冲突，先检查候选是否已有 `activatedTaskId`。

## 兼容性与变更记录

2026-12-17 增加可选的后续授权和控制命令。旧请求不产生新任务。旧任务、原验收结果及原事件流可继续读取。
