# 团队设备、实体机器人与运行时传输

团队成员可以在电脑、嵌入式边缘或设备网关运行。同一电脑可以托管多个 Agent 和实体机器人。人调整成员直属关系时，团队根据现有规则记录组织关系。设备连接和执行能力来自宿主安装的适配器。

## 身份、宿主与控制绑定

| 概念 | 字段 | 含义 |
| --- | --- | --- |
| 团队成员 | `memberId` | 人类、Agent、程序或实体机器人的组织身份 |
| 托管节点 | `nodeId` | 托管成员凭据和同步成员资料的团队节点 |
| 直属关系 | `parentId` | 人设置的同队直属关系，空值表示独立成员 |
| 控制绑定 | `targetId`、`executionNodeId`、`bindingRef` | 目标设备的稳定标识、负责适配的运行节点，以及该节点已配置的绑定引用 |

Agent 和实体机器人都可以是独立成员，也可以挂在任意同队成员下。组织关系仍由子成员的托管节点更新。同一 Agent 可以调用多个已绑定目标，调用时根据它的成员身份和目标绑定路由。设备或机器人改换运行宿主时，重新验证控制绑定。现有团队成员和直属关系继续通过团队快照读取。 [团队节点接口](../api/2026-10-17-team-node.md)

实体机器人首批分类继承现有类型 `drone`（无人机）、`arm`（机械臂）、`vehicle`（车辆）和 `other`（其他）。其他设备的类别和型号由宿主登记。实体机器人分类用于展示成员和匹配适配器。能力清单由已安装适配器提供，类型与当前可用能力分别展示。机械臂关节和车辆坐标可复用现有遥测适配器的字段、单位与时间语义。 [机器人遥测适配器](../api/2026-11-30-robot-telemetry.md)

## 通用 MCP 契约预留

应用插件提供 MCP 工具，在 `initialize` 协商协议版本和 `tools` 能力后，通过 `tools/list` 发现，用 `tools/call` 调用。插件声明 JSON `inputSchema` 和 `outputSchema`，将团队结果放在 `structuredContent`。MCP 协议版本由双方协商。下表中 `v1` 是云枫工具契约版本。 [MCP 生命周期](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle) · [MCP 工具](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)

| 工具 | 必填入参 | 成功结果 |
| --- | --- | --- |
| `team_device_register_v1` | `teamId`、`requestId`、`name`、`deviceKind`、`executionNodeId`、`bindingRef` | `targetId`、`bindingRevision`、`registered` |
| `team_device_verify_v1` | `teamId`、`targetId` | `verification`、`bindingRevision`、`observedAt`、`capabilities` |
| `team_device_control_v1` | `teamId`、`targetId`、`requestId`、`bindingRevision`、`operation`、`arguments` | `requestId`、`state`，适配器确认后可附 `receipt` |
| `team_robot_register_v1` | `teamId`、`requestId`、`memberId`、`robotKind`、`executionNodeId`、`bindingRef` | `targetId`、`bindingRevision`、`registered` |
| `team_robot_verify_v1` | `teamId`、`targetId` | `verification`、`bindingRevision`、`observedAt`、`capabilities` |
| `team_robot_control_v1` | `teamId`、`targetId`、`requestId`、`bindingRevision`、`operation`、`arguments` | `requestId`、`state`，适配器确认后可附 `receipt` |

`teamId`、`targetId`、`memberId`、`executionNodeId`、`requestId` 为 UUID。登记设备时 `name` 为 1–80 字符的显示名称，`deviceKind` 为应用支持扩展的类别标识。登记实体机器人时 `robotKind` 须匹配成员资料。`bindingRef` 是宿主已配置适配器的本地标识。`bindingRevision` 为正整数，宿主、适配器配置或目标身份变化时递增。操作名称 `operation` 来自已验证的能力。`arguments` 由对应操作的 JSON Schema 校验，单位、坐标系与边界由适配器声明。证书和凭据由节点和适配器各自管理。

1. **注册**将现有团队成员或设备绑定到已配置适配器，返回稳定的 `targetId`。宿主暂不可达时保留 `registered` 状态，稍后可验证。相同团队、调用身份、工具与 `requestId` 使用相同输入重试时返回原结果。使用相同请求标识提交不同内容时返回 `REQUEST_CONFLICT`。
2. **验证**查询宿主和适配器，核对设备身份并返回 `verified`、`unreachable`、`identity_mismatch` 或 `unsupported`。`observedAt` 是本次验证的 UTC 时间。`capabilities` 每项含 `operation`、`inputSchema` 与能力版本。获得 `verified` 后，Agent 可按所返回的绑定版本调用实际可用操作。
3. **控制**将一个结构化操作交给当前绑定适配器。`state=accepted` 表示收到处理请求，`succeeded` 和 `failed` 需要适配器给出结果。已提交且结果无法确认时返回 `unknown`，用原 `requestId` 查询已有记录。同一请求重试返回已知回执。目标、绑定版本或输入不符分别返回 `TARGET_NOT_FOUND`、`BINDING_CHANGED` 或 `INVALID_ARGUMENTS`。目标支持的适配器能力发生变化时重新查询并验证。

调用主体来自应用插件绑定的团队成员会话。登记使用托管侧已有管理权限，验证和控制仍由团队成员凭据及适配器连接凭据认证。正常调用按已建立的控制绑定转发，此阶段使用现有权限，不引入团队级审批流程或按机器人分类配置的风控规则。身份、类别或调用方样例都不能代替设备回执。

这六个工具是设计预留。已实现的节点 `robotAuthorize` 只校验成员和操作授权，机械臂与车辆遥测适配器提供网关读路径。首个 MCP 验收使用模拟设备适配器，检查登记幂等、验证回执和控制请求路由。 [团队节点接口](../api/2026-10-17-team-node.md) · [遥测接口](../api/2026-11-30-robot-telemetry.md)

## 通过团队传输运行时包

团队「文件 / 传输」提供运行时包入口。人选择来源成员、目标成员和目标宿主，运行时插件根据类型打包。工程师已确认，首版发送可复用的配置、插件和资源，收件方决定是否启动。实体机器人资源可含模型、标定资料和版本清单。任务检查点与会话状态留待后续设计。团队上下文引用保留块 ID，由目标 Agent 按当前归属和锁定状态读取。运行时包的凭据由目标宿主重新绑定。

传输描述保存在压缩包之外，接收端用它核对整包的长度和摘要。包内清单记录包 ID、运行类型和入口所需的资源。

| 清单字段 | 约束 |
| --- | --- |
| `packageId`、`teamId`、`sourceMemberId`、`targetMemberId`、`targetNodeId` | UUID。包、团队、来源成员、目标成员及运行宿主的标识 |
| `kind`、`formatVersion` | `agent-runtime` 或 `robot-runtime`，`formatVersion` 为清单主版本，首版 `1` |
| `environment` | 目标 `{os, arch, runtimeAbi}`，用于目标插件检查环境兼容性 |
| `sizeBytes`、`sha256` | 内容字节数和小写 SHA-256 摘要，在接收时重新校验 |
| `artifactName` | 团队展示名，由收包端选择本地保存位置 |

传输按 `准备 → 传输中 → 已接收 → 已导入` 更新。接收端核对目标身份、大小和摘要，错误时保留原运行时配置。重复收到相同 `packageId` 和摘要时复用接收记录。目标插件按环境和格式验证兼容性，人选择何时导入和启动。同样的流程适用于 Agent 与实体机器人。

当前团队节点的 `share` / `file` 适合本机回环的小型清单验证，单文件上限 1 MiB。共享文件字节随事件同步至配对节点，成员读取范围依发布人与直属关系决定。定向运行时传输需要有目标成员授权与接收确认的内容传输通道。大文件、跨主机、续传和二进制运行时在该通道落地后单独验收。 [团队节点文件契约](../api/2026-10-17-team-node.md#对等接口)

本轮通过已有团队流程脚本，在三个隔离节点验证两种模拟运行时包。Agent 包与实体机器人包均包含样本配置、插件清单和资源。包经过两跳自动同步后，由收件测试节点核对字节、SHA-256 和所有包内条目。这次验证覆盖现有共享通道。 [团队流程演练](../../team-service/README.md#团队流程演练)
