# Agent Runtime 分区记忆与科研证据

## 接口元信息

| 项目 | 内容 |
| --- | --- |
| 接口标识 | `GET /api/runtime/memory` 和 `POST /api/runtime/memory` |
| 用途 | 在已登记的任务范围内记录、核验、检索、共享和清理记忆 |
| 调用方 | 受信的本机工作台、团队成员工具、科研运行时 |
| 提供方与维护方 | 云枫 Server 的记忆插件和任务模块 |
| 接口类型与环境 | 本机 HTTP API，`http://127.0.0.1:<已绑定端口>` |
| 稳定性和引入版本 | 实验性，应用 `0.1.0` |
| 认证与格式 | 本机进程与浏览器来源校验。团队调用另需成员凭据。GET 无正文，POST 请求和全部响应均为 UTF-8 `application/json` |

## 请求

GET 仅查当前检索模式，不含记忆数量。POST 按下表选择操作，无 URL 查询参数或分页游标。服务端根据 `taskId` 指向的任务确定项目和主体，不接受调用方声明的身份、角色、状态或置信度。

| 字段 | 位置 | 类型 | 必填 | 默认值 | 约束 | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| `Origin` | header | string | 否 | — | 本机前端 | 命令行可省略 |
| `taskId` | body | string | POST | — | 非空，最多 128 个字符 | 选择已登记且明确指定项目的本机任务，团队任务见下文 |
| `action` | body | string | POST | — | 见操作表 | 每次仅允许该操作所需字段 |
| `scope` | body | string | record、capture | — | `global`、`agent`、`project`、`team`、`task` | 全局、当前项目内的主体、项目、团队、单任务 |
| `kind` | body | string | record | — | `working`、`episodic`、`semantic`、`procedural`、`prospective` | 工作、情景、语义、程序、前瞻 |
| `claim` | body | string | record | — | `hypothesis`、`preference`、`rule`、`method`、`commitment` | 假设、偏好、规则、方法、承诺 |
| `subject`、`content` | body | string | record | — | 非空，分别最多 128、2048 个字符 | 事项与内容，均按敏感材料处理 |
| `condition` | body | string | 否 | — | 非空，最多 128 个字符 | 记录适用条件 |
| `expiresAt` | body | string | share 必填，record 可选 | 不设期限 | 有时区的未来 ISO 时间 | 记忆或授权的截止时间 |
| `steps` | body | string[] | method | — | 1 至 5 个不重复的标准操作名 | `baseline`、`measure`、`compare`、`verify`、`report` |
| `workflowTaskId` | body | string | 否 | — | 仅 commitment 可带 | 已登记的定时工作流，必须是同一主体和项目 |
| `query` | body | string | search | — | 非空，最多 128 个字符 | 检索事项和正文 |
| `purpose` | body | string | search、share | — | search 用 `review` 或 `model`，share 用 `method` | 管理核查、模型候选或获准方法 |
| `jobId` | body | string | capture、verify | — | 原任务的已完成科研作业 | 与结果、执行身份和回执交叉核验 |
| `id`、`expectedVersion` | body | string、number | 修改或授权已有记录时 | — | 记录 ID 和当前正整数版本 | 拒绝旧版本写入 |
| `targetId`、`relation` | body | string | link | — | 同一可见分区中的另一条记录、`correlates` | 仅登记推断关联 |
| `replaces`、`replacedVersion` | body | string、number | resolve | — | 同一事项的旧 ID 和正整数版本 | 同时校验两个版本 |
| `destinationTaskId` | body | string | share | — | 另一项目的已登记本机任务 | 仅用于确定目的项目 |

| 操作 | 处理方式 |
| --- | --- |
| `record` | 新建记忆。全局仅接收偏好，人工确认前只对作者可见。方法需选程序类型，承诺需选前瞻类型 |
| `search` | 按授权分区和用途筛选。精确命中优先，其次为全文包含与关联补充 |
| `confirm` | 本机受信管理方显式确认观察项。假设不接受确认，任何记忆都不能扩大权限 |
| `capture` | 仅接收 `task`、`agent`、`project`。服务端从科研作业构造有支持的经历，拒绝自报内容 |
| `verify` | 再次核对同一作业的回执，验收通过才标为已验证 |
| `link` | 每条来源保留一个推断关联，记录目标版本，替换关联会递增来源版本 |
| `resolve` | 指定保留项和被替代项，原子归档旧版，其他冲突仍保留 |
| `share` | 仅能授权已确认、无附加条件的项目方法。授权不得超过来源期限 |
| `archive`、`forget` | 归档或删除，立即停止检索并撤销依赖授权。归档后仍可凭新版本删除 |
| `compact` | 无其他字段。忙时推迟，空闲时仅整理当前作者、当前可见分区最多 8 项到期记忆 |

团队 POST 使用 `{permit,request}`。上表字段全部放入 `request`，操作仅允许 `memory.search`、`memory.record`、`memory.archive` 和 `memory.forget`。凭据绑定 `JSON.stringify(request)` 的 SHA-256 小写十六进制摘要。成员通过可信团队节点的 `taskPermit` 获取凭据，30 秒内仅可使用一次。签发后不得改变字段顺序、内容或任务。

## 响应

成功均为 HTTP 200。操作特有的字段只在对应响应中返回，不适用的可选字段省略。

| 字段 | 类型 | 必定返回 | 约束 | 说明 |
| --- | --- | --- | --- | --- |
| `retrieval` | string | GET | `local` | 无外部嵌入，使用本机检索 |
| `items` | array | search | review 最多 10 项，model 最多 3 项 | 不含隐藏命中总数，未命中返回空数组 |
| `item` | object | 记录变更 | 同 `items[]` | 当前版本。删除后仅保留 `id`、`source`、`version`、`status` |
| `item.id`、`item.version` | string、number | 是 | UUID 与从 1 开始递增的整数 | 记录身份与写入版本 |
| `item.scope`、`item.kind`、`item.claim` | string | 删除外 | 同请求枚举，系统经历的 claim 为 `experience` | 可见范围、类别和性质 |
| `item.subject`、`item.content` | string | 删除外 | 同请求限制 | 获准跨项目的方法仅含约定的通用步骤 |
| `item.source` | string | 是 | 来源任务 ID 或 `shared_method` | 跨项目使用授权 ID 作为引用，不携带源任务内容 |
| `item.status` | string | 是 | `observation`、`hypothesis`、`supported`、`verified`、`human_confirmed`、`disputed`、`retired`、`deleted` | 观察、假设、有支持、已验证、人工确认、争议、归档、删除 |
| `item.steps`、`item.condition`、`item.expiresAt` | string[]、string、string | 否 | 同请求，时间统一为 UTC | 方法、条件和期限 |
| `item.workflow.taskId`、`item.workflow.at` | string | 已绑定承诺 | 工作流 ID、UTC 时间 | 原定时任务引用，是否执行由其当前状态决定 |
| `item.evidence.jobId`、`item.evidence.receipt`、`item.evidence.passed` | string、string、boolean | 科研经历 | 作业 ID、`sha256:` 摘要、验收结果 | 不返回实验输出和模型反思正文 |
| `item.relation.targetId`、`item.relation.targetVersion` | string、number | 有效关联 | 目标 ID、建立关系时的目标版本 | 目标过期、改变或不可见后停止展示 |
| `item.relation.type`、`item.relation.source`、`item.relation.status`、`item.relation.basis` | string | 有效关联 | `correlates`、来源任务 ID、`hypothesis`、`inferred` | 仅供核查，不能沿关联升级证据 |
| `items[].via`、`item.replaces` | string | 否 | 记录 ID | 关联来源或已被替代的记录 |
| `grant.id`、`grant.purpose`、`grant.version`、`grant.expiresAt` | string、string、number、string | share | UUID、`method`、源版本、UTC 时间 | 授权引用及其边界 |
| `processed`、`deferred`、`more` | number、boolean、boolean | compact | 0 至 8、是否推迟、是否还有待处理记录 | 推迟时省略 `more` |

科研的 `task.memoryUse[]` 保留 `id`、`scope`、`source` 和可选 `version`。旧版确认记忆的版本是内容摘要，受控记忆的版本是整数。实际模型请求只携带当前决策所需的引用、确认状态和简短相关片段。

## 错误码

业务错误返回 `error.code`、`error.message` 和 `error.retryable=false`。

| 代码 | 含义 | 可重试 | 处理建议 |
| --- | --- | --- | --- |
| 400 `memory_denied` | 字段、用途、范围、步骤或时间不合法 | 否 | 按操作核对必填字段，移除自报身份与证据 |
| 403 `memory_denied` | 无合格任务、无读写权、成员凭据无效或已消费 | 否 | 核对任务和成员关系，经授权后重新签发凭据 |
| 403 | 浏览器来源不受信任 | 否 | 使用本机前端 |
| 404 `memory_denied` | 记忆插件已关闭 | 否 | 检查服务配置 |
| 409 `memory_denied` | 版本过期、重复提取、证据不足、目标工作流无效或操作冲突 | 否 | 先重新查询并复核来源、版本和授权 |
| 500 | 本机存储异常 | 修复后 | 先查询持久化结果，确认未成功后至多补交一次 |

## 权限与安全

- 浏览器来源仅允许受信本机地址。无 Origin 的本机进程仍在信任边界内，任务 ID 和 Origin 均不提供多用户认证。`confirm`、`share` 和 `resolve` 只供受信本机管理工具提交人工决定。
- 先确定可见分区，再执行正文、关联和相关性检索。只有作者可改其记录。团队主体仅访问经独立核验的已接受、仍有效派工对应的团队分区，复核人只读。团队凭据不开放本机记录。
- 跨项目分享须显式选定来源、目的、用途和截止时间。目标项目仅能看到由标准操作名生成的方法。授权读取时重新核验来源状态、版本和争议，私有材料、样本、路径和凭据均不参与方法生成。全局偏好由用户直接确认，禁止录入项目样本和凭据。
- 客户端不得记录凭据、记忆正文或完整请求，不应缓存记忆列表。服务端本机保存必要正文和授权，删除保留引用与防重复提取的摘要，已发送给外部服务的内容无法追溯撤回。

## 行为约束

1. 同一分区的同一事项、性质和条件出现不同确认内容时，检索明确标记争议。未解决前对模型隐藏。推断关系只展开一跳。排序先精确、后全文、再关联，直接命中同分时本地较新记录优先。
2. 搜索、确认或分享不会启动工作流、工具或模型。前瞻记录可单独提示，定时动作只由已登记工作流执行。任务中断恢复或删除记忆后，每次实际发送模型前重查有效记录，不能用历史正文补齐失效引用。
3. 同一权限范围内规范化正文重复写入返回 409。确认、归档和删除需要匹配版本。对同一方法与目标重复授权会更新授权有效期。已删除内容不得靠换主题重新提取。删除不会修改既有科研作业、报告或工作流。
4. 每次新记录后让出事件循环，再尝试整理当前范围已到期项。忙时不处理，无需轮询。显式整理一次只处理一个批次，后续可再次发起。无变化不调用模型。授权到期在查询时即时生效。
5. 本机短事务串行写入。断开 HTTP 连接不保证撤销已提交操作，超时后先读状态再决定是否重发。团队核验设 5 秒超时，失败需重新取得一次性凭据。无额外客户端幂等键、独立取消接口或速率配置。

## 调用示例

在已选择任务的本机工作台，`taskId` 使用当前任务的 ID。

```js
const response = await fetch("/api/runtime/memory", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ taskId, action: "search", purpose: "review", query: "基线" })
})
const { items, error } = await response.json()
console.log(items?.length ?? error?.code)
```

没有获准结果时的响应如下。

```json
{"items":[]}
```

核验版本过期时返回 HTTP 409。

```json
{"error":{"code":"memory_denied","message":"请核对记忆范围、用途与版本","retryable":false}}
```

## 兼容性与变更记录

原 `/api/memory` 继续访问原有记忆，受控分区由同一插件管理，不自动导入旧数据。设置 `YUNFENG_DISABLE_MEMORY_PLUGIN=1` 后重启服务会停用分区入口、科研记忆检索与反思候选写入。旧客户端不必升级。

| 日期 | 版本 | 变更类型 | 内容 | 迁移说明 |
| --- | --- | --- | --- | --- |
| 2026-12-17 | 0.1.0 | 兼容新增 | 任务分区、科研证据、关系、方法授权与到期整理 | 新任务按需启用，旧数据保留 |
