# 团队共享上下文与运行时

人在团队工作台管理上下文积木，为每块选择接收 Agent。Agent 的组织身份在团队中，实际进程可以运行在本机、另一台电脑或边缘宿主。设备与实体机器人通过宿主适配器连接，运行时包通过团队传输到指定收件人。

![团队上下文读取、Agent 插件、实体控制与运行时传输](../architecture/team-context-and-runtimes.png)

[SVG 矢量图](../architecture/team-context-and-runtimes.svg) · [Excalidraw 可编辑源图](../architecture/team-context-and-runtimes.excalidraw)

## 四条路径

| 路径 | 设计 |
| --- | --- |
| 共享上下文 | 人可以拖动、删除、分配、锁定和解锁积木。托管节点保存正文并核验每次读取。锁定后，人可整理占位，Agent 的列表和直读均无标题或正文。 [共享上下文](team-shared-context.md) |
| 外部 Agent | 团队成员绑定运行宿主和应用内连接器。Codex、DeepSeek Harness、Claude Code、Pi 等插件各自探测实际能力。外部版本升级后，保留通过探测的能力，运行结果按原回执核对。 [Agent 连接器](team-agent-connectors.md) |
| 设备与实体机器人 | 分别预留注册、验证和控制 MCP 工具。宿主适配器声明当前可执行操作。首版团队侧沿用成员认证、设备连接和目标绑定检查。 [设备与实体机器人](team-entities-mcp.md#通用-mcp-契约预留) |
| 运行时传输 | 首版发送可复用的配置、插件和资源。收件端校验完整性与目标环境，收件方决定是否启动。 [运行时传输](team-entities-mcp.md#通过团队传输运行时包) |

## 同一团队里的关系

例如「科研 Agent」在工作站运行，直属于项目负责人，调用由边缘电脑托管的机械臂。团队分别记录 Agent 的直属上级、实际运行宿主和机械臂控制绑定。负责人可以改组织关系，运行宿主和控制绑定各自维护。无人机、机械臂、车辆和其他类别沿用同一成员模型。

## 当前基础与下一步验收

仓库已有本机团队节点、成员凭据与组织关系，Server 已接入 Pi 嵌入式 SDK，团队 SDK 已支持机械臂和车辆遥测。图中的共享上下文、外部 Agent 连接器、通用 MCP 控制和定向运行时包传输为本轮设计。现有团队节点使用回环连接，可先用隔离节点和模拟适配器核对接口。 [团队节点](../../team-service/README.md) · [Pi 运行架构](../development/2026-10-15-runtime-architecture.md) · [机器人遥测](robot-telemetry-adapters.md)
