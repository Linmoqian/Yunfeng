# 本机团队成员的正式委派、执行与接收

## 接口元信息

| 项目 | 内容 |
| --- | --- |
| 接口标识 | `POST /api/runtime/team`，配合 `POST /v1/member` 的 `taskPermit` 与 `redeemTask` |
| 用途 | 使用已有团队成员身份，核对正式派工、受限材料、责任交接和交付证据 |
| 调用方 | 团队成员 SDK 的 `teamTask(server, request)`，本机 Server 负责核验 |
| 提供方 | Yunfeng Server、团队节点 |
| 稳定性 | 实验性 |
| 引入版本 | 0.1.0 开发版，TEAM-01 至 TEAM-04 |
| 维护方 | Server 任务模块与团队成员 SDK |
| 环境与 Base URL | 本机 Server 根地址见[后端接口](backend-api.md)。节点地址取自服务启动配置 `YUNFENG_TEAM_NODE_URL` |
| 认证 | 已启用的本机成员取得绑定请求摘要的一次性凭据，Server 向受信任节点核实 |
| 请求与响应类型 | `application/json`，UTF-8。无查询参数、路径变量或 Cookie |

先在本机[登记指派](2026-12-17-team-assignment.md)。登记返回的 `task.id` 是以下请求的 `taskId`。原始登记标识 `assignmentId` 用于重投登记，不能代替任务标识或凭据。

## 请求

### 成员凭据

SDK 向[团队节点](2026-10-17-team-node.md)发送 `POST /v1/member`。签发时用成员令牌，核验时改用一次性凭据。

| 字段 | 位置 | 类型 | 必填 | 默认值 | 约束 | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| Authorization | header | string | 是 | — | `Bearer` 加凭据 | 仅发给已配置节点 |
| action | body | string | 是 | — | `taskPermit` 或 `redeemTask` | 签发或消费 |
| digest | body | string | 是 | — | 64 位小写十六进制 | 对 `JSON.stringify(request)` 的 UTF-8 字节计算 SHA-256，须保留键顺序 |
| scope | body | string[] | 否 | — | 仅核验使用，最多 4 个成员标识，从直接管理者到根管理者 | Server 按现有任务推导，拒绝失效的责任链 |

### Server 请求

| 字段 | 位置 | 类型 | 必填 | 默认值 | 约束 | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| permit | body | string | 是 | — | 64 位小写十六进制，仅用一次 | 不能携带成员令牌 |
| request | body | object | 是 | — | 外层仅允许这两个字段 | 下表均为此对象中的字段 |
| action | request | string | 是 | — | 见下方动作表 | 一次只做一件事 |
| capability | request | string | 否 | 全部 | 仅 `directory`，精确匹配 | 匹配可见的声明或已验证能力 |
| taskId | request | string | 按动作 | — | 除 `directory` 外必填，1 至 64 字符 | 已登记任务 |
| requestId | request | string | 按动作 | — | 除 `directory`、`material` 外必填，1 至 128 字符 | 同任务去重键，建议 UUID |
| purpose、requirement | request | string | 提议时 | — | 各 1 至 240 字符 | 目的、约定交付要求 |
| cost | request | number | 提议或协商时 | — | 有限正数，协商不得增加 | 约定成本单位，不触发支付 |
| expiresAt | request | integer | 提议时 | — | 将来的 Unix 毫秒时间戳 | 限制所有操作的有效期 |
| reviewerId | request | string | 否 | 发起者接收 | 另一名可见、启用、非观察者的直属成员 | 指定后必须独立复核 |
| materials[] | request | object[] | 否 | 空 | 根派工最多 8 项，内容不能重复 | 只允许管理者显式提供材料 |
| materials[].name | request | string | 有材料时 | — | 1 至 96 字符，不接受路径、冒号和控制字符 | 仅作显示，须可公开给本机任务查看者 |
| materials[].text | request | string | 有材料时 | — | 单项 UTF-8 最多 64 KiB | 原文，仅按权限读取 |
| materialId | request | string | 读取时 | — | 获准的 64 位 SHA-256 标识 | 读取单项材料 |
| delegation.maxDepth、delegation.maxTasks | request | integer | 开启递归时 | 关闭 | 根提议指定，两项分别为 1 至 3 和 1 至 8 | 子委派最大层级、全树子单累计数量 |
| parentTaskId | request | string | 子提议时 | — | 已由本人接受且尚未交付的同项目任务 | 不允许再指定新授权范围 |
| materialIds | request | string[] | 按动作 | 子提议为空 | 子提议仅选上级材料子集。议题须选 1 至 8 项本单材料 | 不接受新正文或任意路径 |
| resource.key | request | string | 声明资源时 | — | 1 至 96 个英文字母、数字、点、下划线或连字符 | 项目内的逻辑资源名 |
| resource.mode、resource.isolated | request | string、boolean | 模式必填 | 隔离默认为假 | `read` 或 `write`，仅写可隔离 | 子单不能申请新资源。资源版本由服务决定 |
| reason | request | string | 协商、拒绝、取消、交接或上报时 | — | 1 至 240 字符 | 回执原因 |
| offerId | request | string | 确认协商时 | — | 本次协商回执标识 | 确认新条件 |
| revision | request | string | 存在修订时 | — | 最新确认或交接的回执标识 | 接受时须与当前条件相符 |
| executionId、generation | request | string、integer | 执行及以后 | — | 接单回传的执行标识和 1 至 4 的当前代次 | 交接、交付、复核、议题及接收均须携带 |
| nextMemberId | request | string | 交接时 | — | 另一名符合条件的直属成员 | 禁止交给复核人或历史执行人 |
| decision | request | string | 复核时 | — | `approve` 或 `reject` | 独立意见 |
| evidence | request | string | 复核或议题评论时 | — | 1 至 240 字符 | 可公开的证据引用或缺口 |
| topic、position、conclusion | request | string | 对应动作时 | — | 每项 1 至 240 字符 | 议题、立场、结论 |
| issueId | request | string | 评论、结论或上报时 | — | 正在讨论的议题标识 | 不得跨议题提交 |
| deadline | request | integer | 开议题或结论时 | — | 将来的 Unix 毫秒时间戳，不晚于派工到期 | 处置期限 |
| responsibleId | request | string | 结论时 | — | 本议题参与者之一 | 责任人 |

| 动作 | 操作人 | 结果 |
| --- | --- | --- |
| `directory`、`material` | 已核实成员、获准参与者 | 查询可见成员或读取获准材料 |
| `propose` | 有直接管理关系的编辑者 | 提出范围和期限 |
| `negotiate`、`confirm` | 受派人、发起人 | 最多三轮协商，确认产生新修订 |
| `accept`、`reject` | 受派人本人 | 接单或明确拒绝 |
| `cancel`、`handoff` | 在原责任链内仍有编辑权限的原发起人 | 撤销或转交。原执行者停用或调离后仍可收回这份委派，不能据此再读取原材料。交接必须由当前可见的直属新执行者再次接受 |
| `execute`、`deliver` | 当前执行者 | 核验材料副本或将本代已生成结果交付。未授权材料时只核对不可变的原指派诉求，结果标记为 `assignment.sha256`，不读取项目文件，也不证明其他作业已完成。只接受动作和四个身份字段 |
| `review` | 指定的独立复核人 | 通过或驳回 |
| `openIssue`、`comment`、`conclude` | 在册参与者、参与者、原发起人 | 接单后可就已有材料发起有期限的异步会议，完成结论前不自动执行。驳回后由原发起人组织补证，形成结论后重新独立复核 |
| `escalate` | 在册参与者 | 指派尚有效时可以将未决议题交回原管理者，封存本轮意见。原管理者可在轮次上限内重新组织或撤销，不直接视为通过 |
| `receive` | 发起人 | 核对当前状态和资源基线后接收交付 |

## 响应

HTTP 200 表示本次动作成功。只读操作返回所请求的目录或材料。修改返回回执与当前委派快照，旧代迟到交付只返回回执、任务标识和重复标记。

| 字段 | 类型 | 必定返回 | 约束 | 说明 |
| --- | --- | --- | --- | --- |
| permit | string | 签发 | 64 位小写十六进制 | 不写入任务或日志 |
| memberId、nodeId、teamId | string | 核验 | 团队成员、宿主、团队标识 | 由节点核实 |
| access、kind、scopeGranted | string、string、boolean | 核验 | 成员角色、种类及范围判断 | 每次核实时读取当前授权 |
| visible[] | object[] | 核验 | 仅已启用、同机的本人和直属成员 | 标识、名称、种类、角色、状态与声明能力。无上级清单 |
| members[] | object[] | 目录 | 未匹配时为空 | 无分页，不承诺固定顺序 |
| members[].memberId、nodeId、name、kind | string | 每一项 | 种类为 human、agent、program、robot | 只显示可见成员 |
| members[].available、observedAt | boolean、integer 或 null | 每一项 | 在线或空闲，最近状态观测时间为 Unix 毫秒 | 未观测时为 null。可用性不授予设备权限 |
| members[].declared | string[] | 每一项 | 技能或能力名称 | 程序上报的目录租约最多 90 秒 |
| members[].verified[] | object[] | 每一项 | `capability`、`verifiedAt`、`receipt` 均为字符串 | 按能力分别保留最近一次接收的能力、ISO 8601 验证时间和接收回执标识 |
| materialId、text | string | 材料 | 摘要与对应正文 | 仅此动作返回正文 |
| taskId、duplicate | string、boolean | 修改 | 任务标识与重复标记 | 重复不再执行 |
| receipt | object | 修改 | `id`、`requestId`、`memberId`、`action`、`digest`、`at` 均为字符串 | 回执标识、请求标识、实际操作成员、动作、请求摘要、ISO 8601 时间 |
| receipt.mergedSha256 | string | 实际写入时 | 已核验的 64 位小写十六进制 SHA-256 | 只在已获本机授权的目标接收成功时提供，不返回路径 |
| receipt.evidence、decision | string | 否 | 适用时返回证据或原因以及复核决定 | 决定为 `approve` 或 `reject` |
| receipt.late、executionId、generation、sourceReceipt | boolean、string、integer、string | 否 | 旧代事实标志、执行标识、代次、上级撤销来源 | 各字段按动作出现 |
| assignment | object | 普通修改 | 保留原 `assignmentId`、`memberId`、`nodeId`、`message` | 原受派人与当前执行者可不同 |
| assignment.status | string | 有委派时 | pending、proposed、negotiating、accepted、executed、delivered、approved、disputed、completed、rejected、cancelled | 当前业务状态 |
| assignment.proposal | object | 已提议时 | 提议字段及 `teamId`、`managerId`，可带 `revision` | `materials[]` 只有 `id`、`name`。`resource.base` 可指向上个已接收执行，`resource.revision` 是本机按实际项目确定的基线摘要 |
| assignment.counter | object | 协商中 | `id`、`cost`、`reason` | 待确认的回执、成本和理由 |
| assignment.execution | object | 接受后 | `id`、`ownerId` 是字符串，`generation` 是正整数 | 当前执行及唯一所有者 |
| assignment.execution.result | object | 已核验时 | `capability` 为 `material.sha256` 或 `assignment.sha256` | `files[]` 包含 `id`、`sha256`、`bytes`、`lines`。按原始 UTF-8 字节统计，以换行分隔，末尾未换行非空段计一行 |
| assignment.history、receipts | object[] | 有记录时 | 历史执行与累计回执 | 交接保留原代测量值 |
| assignment.ancestry | object[] | 子单 | 各项有 `taskId`、`executionId` 和 `generation` | 从根单到直接上级 |
| assignment.issue | object | 已开议题时 | `id`、`kind`、`topic`、`materialIds`、`participants`、`deadline`、`notes` | `kind` 区分 `meeting` 与 `dispute`，旧记录缺省属争议。记录成员、材料、主题和期限。`notes[]` 含成员标识、证据、立场和时间。结论后含 `responsibleId`、`conclusion`。上报时记录 `escalation` 的 `reason`、`by`、`to`、`at` |
| assignment.previousIssues | object[] | 重开或交接后 | 历史议题，交接中止的未结议题记 `supersededBy` 回执 | 不向新会议带入旧意见 |

## 错误码

| 代码 | 含义 | 可重试 | 处理建议 |
| --- | --- | --- | --- |
| 400 `team_invalid_action` | 动作或参数错误 | 修正后 | 检查字段、长度和有效期 |
| 403 来源限制 | 跨站调用运行时 | 否 | 使用受信的本机应用，错误体为字符串 `error` |
| 401、403 `service_auth_required` | 独立用户服务缺少有效证明或在普通服务操作本机文件授权 | 核实后 | 使用已签名的独立用户服务 |
| 403 `team_identity_required` | 未配置受信节点、凭据失效、请求被更改或核验失败 | 确认节点后 | 从原成员 SDK 获取新的凭据 |
| 403 `team_forbidden` | 身份、组织关系、材料、状态或委派范围不足 | 否 | 向有权管理者核实范围 |
| 403 `team_expired` | 派工已到期 | 否 | 重新授权后另行派工 |
| 409 `team_conflict` | 状态、去重内容、执行代次或证据不符 | 核对后 | 从权威快照确认，不自动覆盖 |
| 409 `team_resource_unavailable` | 协作预留存储不可用 | 修复后 | 检查用户私有目录和本机磁盘，恢复后使用原请求标识重查 |
| 409 `team_resource_busy` | 同项目有其他冲突的预留 | 释放后 | 等待持有者完成或撤销 |
| 409 `team_merge_unconfirmed` | 先前接收已开始，结果仍需核对 | 原请求 | 核实原任务，凭同一成员、同一接收请求及有效授权核对暂存结果。不能用取消或新键跳过核对 |
| 409 `team_merge_conflict` | 基线已变化或多个结果相互冲突 | 否 | 保留双方结果，人工核对后提出新请求 |
| 500 | 服务内部失败，提交状态可能未知 | 核对后 | 查询原任务，禁止直接换键执行 |

业务错误返回 `error.code`、`error.message`。节点凭据无效、已使用、轮换、停用或签发容量已满时，节点按原契约返回 403 `NODE_FORBIDDEN`。旧成员服务缺少该功能时 SDK 抛出 `TEAM_TASK_UNAVAILABLE`。

## 权限与安全

- 独立用户服务使用 `connectMember(address, token, proof)`，`proof` 按[用户服务签名](2026-12-17-runtime-service.md)给 `POST /api/runtime/team` 的精确 JSON 生成一次证明，接收 `{ method, path, body }`，成功返回 `{ port, proof }`。只有与返回端口一致的 `http://127.0.0.1:<端口>` 可接收这组材料和证明。不提供适配器时保持原独立成员请求，启用后获取证明失败不得降级。成员令牌和控制密钥均不发送到 Server。
- Node SDK 可从 `@yunfeng/team-sdk/user-service` 导入 `userServiceProof(dataDir)`，传入受控用户服务的本机绝对目录作为签名适配器。每次业务证明前核验当前描述文件、进程存活及 `/api/health` 对本次挑战的回应。验证失败抛出 `TEAM_SERVICE_UNVERIFIED`，不发送材料或成员凭据。子入口不随普通浏览器入口加载。
- Server 只信任启动配置中的 HTTP 回环根地址 `127.0.0.1` 或 `[::1]`，拒绝凭据、查询参数、额外路径和重定向。未配置时拒绝正式操作。客户端不能选择服务端核验节点。
- 长期成员令牌只发送到原团队节点。每次请求使用绑定摘要的短时凭据，节点仅在内存中保存，最长 30 秒，同时最多保留 256 份。消费、成员令牌轮换或节点重启后失效。令牌与凭据不得写入日志、任务正文或示例。
- 观察者可以查其可见目录，不能接受或操作任务。协作组由显式派工的发起人、受派人和可选复核人组成。接单前仅发起人可读取材料，终态、超期、组织关系失效或上级撤销后收回访问。交接后原执行者不能读取材料。
- 原文与普通任务摘要、清单、事件分离。本机受信任务查看者能看到标题、材料名、摘要和证据引用，请勿把秘密写入这些字段。派工只允许固定的副本核验流程，不能传入执行脚本、工具、设备授权、目录或自报结果。

## 行为约束

```mermaid
sequenceDiagram
    participant M as 发起人
    participant S as 本机 Server
    participant N as 团队节点
    participant W as 执行者
    participant R as 独立复核人
    M->>S: 在已登记任务上提议
    S->>N: 每次操作均核验一次性凭据与当前责任链
    N-->>S: 返回核验范围
    W->>S: 本人确认当前条件
    S-->>W: 单一执行标识与代次
    W->>S: 执行固定材料核验
    S-->>W: 返回逐文件实测
    W->>S: 交付当前代结果
    opt 事先指定独立复核
        R->>S: 提交通过或驳回的证据
        S-->>M: 驳回时待补证并重新复核
    end
    M->>S: 核对通过后接收
```

- 普通评论、看板移列和重复同步都不接单，不启动模型。每次修改都检查当前任务状态，任务和回执从原任务快照恢复。接收成功后任务完成，取消或拒绝后归档。
- 成员 SDK 每个 HTTP 请求超时 20 秒，Server 向节点核验最多 5 秒。不自动重试，不缓存服务端响应。超时后先查询任务，如确需重查同一操作，沿用同一成员、同一请求及同一键重新取得凭据，至多人工重试一次。改动内容须明确作为新动作。
- 根任务明确允许时，受派人中具备编辑权限者可向自己的直属成员提出子单。成本总和不得超过上级，期限不能晚于上级，层级和累计总量受根单限制。禁止闭环、新材料和资源扩权。上级交付前须处理仍有效的未结子单。取消或交接先撤销本代，再归档受影响的子单，保留已生成事实。重查原撤销回执可补齐尚未归档的子单。
- 同一用户的不同数据目录共享项目写预留。项目按磁盘目录标识核对，键名、链接或别名不能分割实际项目。预留覆盖整个项目，读共享、写独占。每次交接和请求重试时按任务和代次核对，接收、拒绝、撤销或到期后回收，重启不会提前释放。用户目录下 `.lin/team-resources` 只保存散列标识、代次、模式、期限和未完成接收的暂存凭据，拒绝链接。
- 普通资源只核验副本，不修改项目文件。需要实际合并时，本机必须先在[登记指派](2026-12-17-team-assignment.md)时签名指定 `assignment.target`，成员只能提交一个摘要相符的材料和隔离写提议，必选独立复核人。成员不可设置、覆盖或读取本机目标信息。
- 仅原管理者的 `receive` 有权触发文件合并。接收时复核人和执行者仍须具备相应资格。服务重新核查结果摘要、目标身份、原件摘要、项目预留和期限。新结果只写入原位置，冲突时保留新旧内容，等待本机确认。重试原接收回执不会再次写入。
- 实际合并要求目标卷支持硬链接。服务先持久记录接收摘要和随机标识，再在目标旁的 `.yunfeng-merge-*` 暂存目录内准备副本。切换时若其他进程已占用目标，不会替换对方文件。只有已提交接收回执才清理核对过的原件和副本。
- 如果进程在切换期间退出，原路径可能暂时不存在。重启后由原管理者重新签发相同请求。服务以原接收身份校验暂存原件、目标文件及摘要，已安装的副本只核对回执。权限已失效、暂存证明不足或外部进程改写时，先停止写入并交由本机负责人处理。该流程覆盖进程中断，不承诺硬盘断电和文件系统损坏恢复。
- 交接保留执行标识并递增代次，每代只接纳一份迟到事实，不能改变现任状态或验收结论。
- 每份委派最多 4 轮议题，每轮上限 12 条意见，完成后重开需重新提供参与者意见。此前的记录保存在 `assignment.previousIssues[]`，不能按旧议题补写。分歧议题中，执行人与复核人必须各自留证。发起人登记结论和责任人后仍须独立复核。无法达成一致时由授权管理者决定取消或另行派工。到期后停止访问，交付事实按项目保留。

## 调用示例

调用方已有受保护配置组装的管理者 `manager`、直属执行者 `worker`、本机 `server` 根地址，以及已登记给该执行者的 `taskId`。两个成员分别确认自己的操作。

```ts
const change = () => ({ taskId, requestId: crypto.randomUUID() });
const offer = await manager.teamTask(server, {
  action: "propose", ...change(), purpose: "检查样本是否一致",
  requirement: "交付逐文件摘要", cost: 1, expiresAt: Date.now() + 600_000,
  materials: [{ name: "sample.txt", text: "abc" }],
});
const reply = await worker.teamTask(server, { action: "accept", ...change() });
const execution = reply.assignment.execution!;
const step = () => ({ ...change(), executionId: execution.id, generation: execution.generation });
const measured = await worker.teamTask(server, { action: "execute", ...step() });
const first = measured.assignment.execution!.result!.files[0];
if (first.sha256 === offer.assignment.proposal.materials[0].id && first.bytes === 3) {
  await worker.teamTask(server, { action: "deliver", ...step() });
  await manager.teamTask(server, { action: "receive", ...step() });
}
```

示例的测量项应返回 `bytes` 为 3、`lines` 为 1，`sha256` 为 `ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad`。

## 兼容性与变更记录

2026-12-17 增加可选的成员任务能力。旧登记、消息、成员令牌与程序目录入口继续使用原契约。未接入此能力的客户端仍可查看登记记录，不能通过通用命令代替正式接单。客户端应容忍新增响应字段。当前验证范围为同机隔离节点和受信本地 Server，跨机通信与真实设备授权另行验收。
