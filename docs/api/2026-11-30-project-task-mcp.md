# 项目任务 MCP

## 接口元信息

| 项目 | 说明 |
| --- | --- |
| 服务 | `node server/scripts/mcp-task-gateway.mjs` |
| 调用方 | 在本机受信宿主中运行的 MCP 客户端 |
| 版本 | 实验性 `0.1.0`，stdio JSON-RPC |
| 能力 | 指定任务的摘要和事件。显式授予写能力后，可以交办待确认任务。 |

## 请求

| 工具 | 字段 | 类型与约束 |
| --- | --- | --- |
| `task_read` | `taskId` | 必填，1 至 128 个 ASCII 字母、数字、下划线或连字符。 |
| `task_events` | `taskId`、`cursor`、`limit` | 任务 ID 与同一 MCP 进程签发的游标必填。游标最多 128 字符，数量默认为 50，可取 1 至 50。 |
| `task_submit` | `projectId`、`requestId`、`goal`、`mode` | 均必填。两种标识沿用任务 ID 的字符约束。目标为 1 至 4000 字符。模式为 `development` 或 `research`。 |

工具输入按字段白名单校验。游标由同一任务的 `task_read` 或 `task_events` 返回。交办以修剪首尾空白后的目标和模式判断是否同参。

## 响应

`task_read` 返回 `task` 和 `cursor`。任务摘要包含任务与项目标识、可空的模式、状态、运行阶段、科研阶段、待审批数量和时间。任务标题、消息、工作目录和审批正文不进入摘要。`task_events` 返回 `taskId`、`events`、`cursor` 和 `hasMore`。事件记录包含 ID、序号、类型、时间和可识别的状态。

`task_submit` 返回 `projectId`、`requestId`、`taskId`、`mode`、`state: "accepted"` 和 `replayed`。回执表示任务已存储并等待工程师开始。科研交办初始暂停，开发交办保存目标和待开始状态。

## 权限与错误

受信宿主固定 `YUNFENG_MCP_PROJECT_ID` 和 `YUNFENG_MCP_PROJECT_ROOT`。可选 `YUNFENG_MCP_TASK_PORT` 默认为 `8000`。适配器校验任务实际工作目录与配置项目的真实路径一致后读取或续读。写能力的 MCP 进程持有单独授予的 `YUNFENG_MCP_SUBMIT_TOKEN`。任务服务须配置同一项目范围及该令牌的 SHA-256 摘要 `YUNFENG_MCP_SUBMIT_TOKEN_SHA256`。服务核对本机连接、项目绑定和令牌摘要。令牌只通过受信宿主的进程配置交付。

| 错误 | 处理 |
| --- | --- |
| `INVALID_INPUT` | 检查参数是否满足白名单与长度要求。 |
| `ACCESS_DENIED` | 核对项目授权、任务标识和写能力。 |
| `RESYNC_REQUIRED` | 从 `task_read` 获取当前快照与新游标。 |
| `RETRY_LATER` | 服务暂不可用时，稍后读取或重新同步。 |
| `REQUEST_CONFLICT` | 该请求 ID 已绑定其他目标或模式，先核对原交办。 |
| `OUTCOME_UNKNOWN` | 使用原请求 ID 和相同参数核对。已预留但缺少回执时，宿主保留核对状态。 |

## 行为与兼容性

同项目同请求的成功重试返回原任务 ID。适配器对本机请求设两秒上限，限制读响应大小，MCP 重启后从新快照获取游标。开发模式写入目标和会话文件，科研模式保存暂停检查点。工程师从现有任务入口继续，任务服务按当前权限执行。原桌面、手机和任务 HTTP API 沿用既有契约。

使用样例项目 `research-demo`，调用 `task_submit({"projectId":"research-demo","requestId":"review-17","goal":"整理已有的训练对照结果","mode":"research"})`。收到回执后用返回的 `taskId` 查询，再从快照的游标读取事件。运行参考见[实现入口](../../server/scripts/mcp-task-gateway.mjs)。
