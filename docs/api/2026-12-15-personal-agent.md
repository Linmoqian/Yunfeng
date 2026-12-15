# 个人智能体记忆、授权与工作流

## 接口元信息

| 项目 | 内容 |
| --- | --- |
| 接口标识 | GET、POST /memory，PATCH、DELETE /memory/:id，POST /tasks、/tasks/:id/commands、/tasks/:id/interventions/:requestId |
| 用途 | 保存、纠正个人知识，约束任务工具，审批并恢复项目内证据检查，安排一次性通知 |
| 调用方 | 本机受信客户端与隔离验收程序 |
| 提供方 | Yunfeng Server 的记忆插件、任务 Runtime 与科研服务 |
| 稳定性 | 实验性，沿用[任务协议](backend-api.md) |
| 引入版本 | 2026-12-15，任务与记忆 schemaVersion 1 |
| 维护方 | Server 任务、记忆及 Pi 适配模块 |
| 环境和认证 | 本机 Server 的 /api 前缀，沿用宿主信任边界，无新增用户身份认证 |
| 数据格式 | 请求及响应 application/json，GET /tasks/:id/events 使用 text/event-stream |

## 请求

### 记忆

| 字段 | 位置 | 类型 | 必填 | 默认值 | 约束 | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| id | path | string | 更新和删除时 | — | 已有标识 | PATCH 确认或纠正，DELETE 遗忘 |
| kind | body | string | POST 时 | — | preference、project_fact、episode、procedure | 偏好、事实、经历、程序 |
| content | body | string | POST 时 | — | 去空白后非空 | PATCH 传值纠正正文，不传仅确认 |
| lesson、steps | body | string、string[] | 按类型 | — | 经历需要非空 lesson，程序需要非空 steps 数组 | 教训或操作顺序 |
| scope、projectKey | body | string | 项目需标识 | global | global 或 project | 与任务配合时传已存在的项目绝对目录。旧逻辑标识仍可管理 |
| subject | body | string | 否 | — | 同类、同事项才比较优先级 | 例如报告顺序 |
| topics | body | string[] | 否 | 正文分词 | 建议传短关键词 | 明确指定的主题在纠正后保留 |
| candidate | body | boolean | 否 | false | true 作为推断候选 | 仅受信管理调用可代表用户确认 |
| forPrompt、project | query | string | 否 | — | GET 时传 forPrompt 即预览当前有效知识 | 不传项目只预览全局。project 传规范化标识 |
| q、kind、confidence | query | string | 否 | — | 管理列表，置信度为 candidate 或 confirmed | 按最近使用时间降序，不分页。未按项目过滤时展示全部 |

### 任务与审批

| 字段 | 位置 | 类型 | 必填 | 默认值 | 约束 | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| cwd | body | string | 工作流必填 | Server 工作目录 | 已存在项目目录 | 显式指定才建立项目记忆归属 |
| allowedTools | body | string[] | 否 | 既有工具策略 | 开发任务最多 64 个工具名，每个 1 至 100 位字母、数字、下划线或连字符 | 空数组禁用模型工具，setTools 不得扩大上限 |
| workflow.version | body | number | 工作流必填 | — | 1 | 与 mode=research 分开创建 |
| workflow.required | body | string[] | 工作流必填 | — | 非空，引用已有步骤 | 每个必需步骤须有通过的结果，所有实查项均须通过 |
| workflow.steps | body | object[] | 工作流必填 | — | 1 至 32 步，按数组顺序 | id 唯一，action 为 select 或 notify |
| steps[].items | body | object[] | select 时 | — | 每步 1 至 100 项，项内 id 唯一 | id、path、contains 均为非空字符串，项目内相对文本路径和字面匹配条件 |
| steps[].message | body | string | notify 时 | — | 步骤、条目及通知的文本字段各最多 300 字符 | 仅发送到本任务 |
| workflow.trigger | body | object | 否 | 创建时立即执行 | kind 为 manual、time、file 或 task | 依次要求手动启动、带时区的 at、现存文件 path、同项目来源 taskId |
| type | body | string | 命令必填 | — | startWorkflow、pauseWorkflow、resumeWorkflow、disableWorkflow、feedback | 通过 POST /tasks/:id/commands 发出 |
| message | body | string | feedback 时 | — | 非空，最多 2000 字符 | 关联工作流任务或科研最近作业的经历 |
| id、requestId | path | string | 审批必填 | — | 任务与待决请求标识 | GET /tasks/:id/interventions 查看对象和条件 |
| decision、value | body | string、string[] | 审批需 decision | — | approve 或 reject | 批准选篇时传非空、不重复的选中 ID 数组，也支持数组的 JSON 字符串 |

## 响应

| 字段 | 类型 | 必定返回 | 约束 | 说明 |
| --- | --- | --- | --- | --- |
| memory、memories | object、object[] | 按操作 | 新增 201，确认、纠正和查询 200 | 包括 id、kind、content、scope、confidence、source、topics 和时间，按需附带 projectKey、subject、refId、feedback、confirmedAt、originalSource、correctedAt |
| task、sessionId | object、string | 创建成功 | 200 | GET /tasks/:id 返回当前 task，工作流不创建模型会话 |
| task.projectKey、task.allowedTools | string、string[] | 否 | 无项目或未设上限时可缺省 | 已绑定的项目和模型工具上限 |
| task.memoryUse | object[] | 否 | 最近一次选择的 id、scope 和 source | 只说明传给模型的依据，是否遵循须核对回答或产物 |
| task.workflow | object | 工作流 | 包含定义、cursor、results，按需包含 armed、paused、selected、approval | cursor 是从零开始的步骤位置 |
| task.workflow.results[] | object | 有结果时 | step、id、passed、excerpt、sha256 | 有限文本摘录和摘要。不可读项按空文本记录且判失败 |
| ok | boolean | 命令、审批和删除成功 | 200，true | 接受请求。终态以任务快照为准 |

## 错误码

| 代码 | 含义 | 可重试 | 处理建议 |
| --- | --- | --- | --- |
| 400 bad_request、invalid_feedback 或记忆参数错误 | 无效范围、流程、输入或缺少项目回执 | 修正后 | 检查目录、步骤、触发条件和类型 |
| 403 tool_forbidden、workflow_forbidden | 试图扩大授权或从工作流修改 Git | 否 | 重新评估操作范围 |
| 404 task_not_found、missing_receipt 或记忆不存在 | 缺少对应任务、经历或记忆 | 否 | 重新查询当前列表 |
| 409 invalid_approval、approval_changed、workflow_conflict、push_rejected | 选择或审批失效、目标变化、状态冲突 | 重新核实后 | 查任务和待决请求，禁止重放旧批准 |
| 500 服务错误 | 持久化或会话操作失败 | 核实后 | 先查询状态再决定是否重试，创建任务和新增记忆不自动去重 |

## 权限与安全

管理入口面向受信本机用户。项目过滤限定模型使用范围，管理列表可查看整个本地知识库。客户端不得把模型输出直接当成用户管理请求。记忆、原始任务、审批和证据分别保留，遗忘移除记忆库记录，不清除原对话、历史事件或已有产物。避免向日志和公开报告写入真实路径、原文、凭据和个人反馈。

开发任务在 Pi 工具调用前检查工具名，限制旧会话直接执行命令、改工具及派生会话。开放 shell 时，工具名限制不能隔离命令内部行为。POST /tasks/:id/git 申请推送，批准和执行前复核远端、目标地址、分支和提交摘要。工作流禁止调用该入口及 /git/commit。科研命令与写入继续受 [execute 授权](2026-10-18-research-execution.md) 约束。

## 行为约束

- 开发每次推理、科研每次观察重新选择最多 8 条知识。已确认偏好默认参与，其他类型按主题匹配。同类同事项优先项目，再按纠正或创建时间排序。当前明确要求可暂时覆盖偏好，长期变更须走管理入口。实际权限由 Runtime 决定。
- 推断与观察先入候选。重复使用不提高置信度。旧版自动确认且没有确认时间的推断需要重新确认。纠正保留标识和最初来源，反馈只更新关联经历的反馈字段。回答结束不生成成功记录。
- 选篇经批准才读取文件，沿用科研路径保护和文本读取上限。每条结果写入 TaskStore。重启后旧审批失效，手动恢复需再次确认，已保存的步骤与条目标识不重复执行。结果包含失败项时整体验收失败。通知写入任务事件和结果，可从 GET /tasks/:id/conversation 重读。
- 一次性触发默认不注册，最多同时监视 64 个自动规则。时间过期不补跑，文件变化等待 150 毫秒再比对内容摘要，重启按当前内容建立基线。任务事件监听同项目任务完成。停用解除订阅并归档。暂停用于运行中的流程。通知不调用外部通讯系统。

## 调用示例

通过 POST /api/memory 保存全局偏好，再用返回的 id 调用 PATCH /api/memory/:id 纠正正文。

```json
{"kind":"preference","subject":"测试报告排序","content":"测试报告分组顺序为失败、跳过、通过。"}
```

```json
{"content":"测试报告分组顺序为跳过、失败、通过。"}
```

在测试项目有 reports/one.txt 时，POST /api/tasks 创建需确认的选篇步骤。示例使用当前项目作为显式目录。

```json
{
  "cwd": ".",
  "workflow": {
    "version": 1,
    "required": ["核对证据"],
    "steps": [
      {"id":"核对证据","action":"select","items":[{"id":"one","path":"reports/one.txt","contains":"样本数"}]}
    ]
  }
}
```

使用返回的 task.id 和 task.pendingApprovalIds 中的请求标识，向审批入口提交 `{"decision":"approve","value":["one"]}`。检查结果的 passed 以及任务最终状态。

## 兼容性与变更记录

2026-12-15 扩展既有记忆与任务协议。新增状态字段可选，旧任务缺少明确项目时只使用全局知识。保留原有确认调用，停止按次数自动确认。旧的无效项目范围需要补充标识。开发任务不传 allowedTools 时保留原工具策略。参见[开发规格和分阶段验收](../design/2026-12-15-personal-agent-spec.md)。
