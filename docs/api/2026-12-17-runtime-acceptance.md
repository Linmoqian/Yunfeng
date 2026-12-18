# 长期目标的独立验收

## 接口元信息

科研任务沿用 `POST /api/tasks`、`GET /api/tasks/:id`、`GET /api/tasks/:id/events` 和 `POST /api/tasks/:id/commands`。通过 `POST /api/runtime/goals` 确认草案。本页说明目标说明、验收要求和随任务检查点保存的独立结论。原接口见[本地科研自主任务](2026-10-15-research-runtime.md)。

## 请求

新工作台以 `mode: "research"` 和 `brief` 提交目标说明。`brief` 可为空对象，仅接收 constraints（硬约束）、invariants（不变量）、preferences（偏好）、prohibited（禁止项）与 deliverables（交付物），各字段 1 到 500 字，总计最多 1,200 字。文本仅用于约束规划，工具权限和资源限额仍由服务端核对。

含 `brief` 且未提交 `acceptance` 时只观察并提出草案。`POST /api/runtime/goals` 请求包含 `action: "confirm"`、`taskId`、当前 `expectedVersion` 与工程师修订或认可的 `condition`。条件为项目内的 `{kind:"file_exists",path}` 或 `{kind:"metric",path,key,operator,value}`，可选比较符为 >、>=、<、<= 与 ==。旧客户端省略 `brief` 时保留原科研调用契约。

工程师确认多项数值条件时随创建请求提交一个 `acceptance` 对象。各文件均使用项目内相对路径，彼此独立。

| 字段 | 类型 | 约束 |
| --- | --- | --- |
| input | string | 原始输入文件 |
| report | string | 单一候选报告。UTF-8 JSON，最多 64 KiB |
| metrics | array | 1 到 8 条规则，每项包含顶层数值键 key、比较符 operator 和有限阈值 value。支持 >=、<=、== |
| reduction | object | 可选。baseline 为同输入的基线报告，key 为双方指标键，minimumPercent 为大于 0 且不超过 100 的最低降幅 |
| output | string | 可选。交付的还原文件须与输入逐字节一致 |

报告须含非空 `candidateId`、按输入实际字节生成的小写十六进制 `inputSha256` 及指标值。基线须含相同的 `inputSha256` 和正数指标。条件字段不能指定各自的报告路径。

可选的 `explorationBudget` 是决策预算中允许用于间接探索的部分，须为 0 到 `decisionBudget` 之间的有限数，省略或为 0 即不授权。每次执行先扣减两项余额，恢复时不退回旧成本。该额度不授予任何文件、设备或发布权限。

## 响应

`autonomy.decision.mission` 记录 `brief`、`review`、`proposedCondition`、`condition` 和 `confirmedAt`。待确认时 `review` 为 pending。确认后返回 `{"ok":true}`，保留原草案，将状态置为 confirmed 并从观察继续。确认不追加预算。`autonomy.termination` 用 kind 和 at 分别记录结束方式与时间，manual 表示人工结束，verified 表示已验收，cancelled 表示取消。再次打开人工结束的任务时，原记录进入 priorTerminations。已验收目标不可重启。

`task.autonomy.decision.acceptance` 保存工程师提交的规则。`assessment` 在同级给出当前候选、输入和报告摘要，每项 `checks` 保留阈值、可测实际值 `actual` 和未满足差距 `gap`。失效或缺失证据给出原因。需要基线或输出时分别返回已核对的 `baselineSha256`、`outputSha256`。

| status | 含义 |
| --- | --- |
| met | 同版同候选所有条件均通过。仍须核对作业、交付和反思后的证据 |
| partial | 至少一项通过且仍有差距 |
| unmet | 已测条件均未通过 |
| unknown | 文件或指标缺失、不可核验 |
| expired | 输入版本不一致、固定基线被替换或反思期间证据变化 |

任务的 `autonomy.decision.experiments` 保存按实际作业归属的 `rounds`、同输入和同条件的 `best` 及连续无进展次数 `stalled`。节点可附 `hypothesis`，含支持与推翻条件、比较办法、停止条件和可选的本任务历史作业号。候选 `estimate` 的相关性取 direct、indirect、outside 或 conflict，信息增益、新颖度、风险、耗时在 0 到 1 之间，均为估计。受限候选保留 `deferred` 原因，不能据此执行。

## 错误码

确认条件不合法或路径越界返回 400 与 `invalid_goal`。版本过期、已确认、正在接管或目标已关闭时返回 409 与 `goal_changed`。重读任务后由工程师再次核对。

- `400 bad_request` 表示条件格式不支持、路径无效或混用同一文件。任务不会创建。
- `409 goal_frozen` 表示长期目标已达标，继续规划需另立关联目标。读取原结果与归档仍可用。
- 未生成报告、指标为字符串、文件缺失等反映在验收状态中，不按达标处理。

## 权限与安全

建任务前校验路径，读取时再次核对，禁止越界与符号链接。验收条件不给模型增添文件写入、命令执行或数据共享权。决策输入保留约束、当前差距和可定位的文件名。验收摘要及内部核对记录保存在本机。数值来源的真实性依赖受控测量命令及写入权限，不能仅凭 JSON 证明任意外部测量可信。

## 行为约束

按原始字节核对输入和可选输出。以同一输入首份可用基线固定版本。降幅按 `(基线值 - 当前值) × 100 / 基线值` 复算，不采信报告自评。原报告通过后仍须等到作业回执与反思完成，再核验相同输入、报告、基线和所有条件。证据变化时保留原候选并暂停，不能用第二份报告补齐第一份。工程师结束与自动达标分别处理。读取原结论不触发额外推理。

相同方案和已确认输入版本只允许执行一次，改结果文件、换节点名称或改阈值均不构成新方案。未指定版本的旧任务继续按观察到的项目事实判断。初次有效测量建立基线。连续两次未改善且未达成节点时暂停复核，保留历史最佳。后续模型仅接收最近记录、可比较的最佳证据和停滞计数。

## 调用示例

以下对象可作为科研任务体中的 `acceptance`。先在实验目录中保留输入，再让受控实验分别生成基线与候选文件。

```json
{
  "input": "telemetry.dat",
  "report": "results/report.json",
  "output": "results/output.bin",
  "metrics": [{ "key": "roundtrip", "operator": "==", "value": 1 }],
  "reduction": { "baseline": "results/baseline.json", "key": "bytes", "minimumPercent": 10 }
}
```

## 兼容性与变更记录

2026-12-17 新增可选多条件验收。未传 `acceptance` 时保留旧任务的单条件实测方式。已验收目标不再接受会改写计划的重试或补充命令。旧调用回读已达标任务时保留原有任务标识和科研组件。
