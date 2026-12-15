# 团队程序实例与能力目录

## 接口元信息

| 项目 | 内容 |
| --- | --- |
| 接口标识 | `POST /v1/member` 的 `publishProgram` 和 `programs` |
| 用途 | 发布本机程序当前提供的能力和资源，查询本人及直属下级的程序目录 |
| 调用方 | ProgramMember、TeamMember 和受信本机程序 |
| 提供方 | yunfeng-team-node |
| 稳定性 | 实验性 |
| 引入版本 | 0.1.0 开发版，HW-01、HW-02 |
| 维护方 | Team Service |
| 环境与认证 | [团队节点](2026-10-17-team-node.md)启动时返回的本机回环地址，成员 Bearer 凭据 |
| 请求与响应 Content-Type | application/json |

## 请求

| 字段 | 位置 | 类型 | 必填 | 默认值 | 约束 | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| action | body | string | 是 | — | publishProgram 或 programs | 查询只传此字段 |
| catalog | body | object | 发布时 | — | 规范序列化后最多 32 KiB | 全量替换，不接受额外字段 |
| catalog.version | body | string | 是 | — | 标识格式 | 能力版本 |
| catalog.capabilities | body | array | 是 | — | 0–64 项 | 能力声明 |
| catalog.capabilities[].id | body | string | 是 | — | 唯一标识 | 操作名 |
| catalog.capabilities[].effect | body | string | 是 | — | read 或 write | 声明的读写影响 |
| catalog.capabilities[].cancellable | body | boolean | 是 | — | — | 是否支持请求取消 |
| catalog.resources | body | array | 是 | — | 0–128 项 | 当前资源 |
| catalog.resources[].id | body | string | 是 | — | 实例内唯一标识 | 资源别名 |
| catalog.resources[].kind | body | string | 是 | — | 标识格式 | 资源类型 |
| catalog.resources[].capabilities | body | string[] | 是 | — | 不重复，只引用本目录能力 | 资源支持的操作 |

标识使用 1–96 个 ASCII 字母、数字、短横线、下划线、点或冒号。资源别名不要包含设备序列号、目录或凭据。

## 响应

HTTP 200。发布返回对象，查询返回数组，空数组表示可见范围内没有启用的程序。

| 字段 | 类型 | 必定返回 | 约束 | 说明 |
| --- | --- | --- | --- | --- |
| memberId | string | 发布时 | UUID | 节点从凭据确定的发布成员 |
| [].nodeId、[].memberId | string | 每项 | UUID | 宿主与成员身份，名称不作为键 |
| [].presence | object | 每项 | memberId、status、observedAt、expiresAt | 沿用成员心跳，后两项为毫秒时间戳或 null |
| [].available | boolean | 每项 | 仍有有效目录 | 不代表某设备已连接或获得操作授权 |
| [].catalog | object 或 null | 每项 | 同请求 | 未发布、离线、目录过期或仅有远端铭牌时为 null |

## 错误码

| 代码 | 含义 | 可重试 | 处理建议 |
| --- | --- | --- | --- |
| 400 COLLAB_INPUT | 结构、大小、引用或标识错误，或旧节点不支持 | 修正后 | 核对节点版本和完整目录 |
| 403 NODE_FORBIDDEN | 角色、成员凭据或宿主不符 | 重新授权后 | 核实成员与本机身份 |
| 400 COLLAB_NO_TEAM | 无活动团队 | 加入后 | 先完成本机团队配置 |

## 权限与安全

仅启用的本机程序能发布自身目录。查询沿用直属下级可见范围，不接受任意目标 ID。目录只驻留发布节点内存，不写入成员档案、共享文件或同步事件。声明不赋予操作权，设备能力由执行端另行复核。

## 行为约束

本机节点按 Content-Length 接收完整请求，允许请求头和请求体分段到达。读取沿用同一个 5 秒预算，后续分段不会延长超时。

发布完整有效目录时同时报告 online。建议每 20 秒刷新，90 秒未刷新目录失效，普通心跳不能延长目录有效期。主动离线、重新登记本机成员、轮换凭据或节点重启后须重新发布。非法目录被拒绝，不覆盖上一份有效目录。多次发布不累积资源。

## 调用示例

```json
{"action":"publishProgram","catalog":{"version":"1.0.0","capabilities":[{"id":"uart.observe","effect":"read","cancellable":true}],"resources":[{"id":"board-a","kind":"uart","capabilities":["uart.observe"]}]}}
```

```json
{"action":"programs"}
```

## 兼容性与变更记录

2026-12-15 新增两项成员动作和 SDK 的 `ProgramMember.publishProgram()`、`TeamMember.programs()`。已有成员服务可以暂不实现扩展方法，此时 SDK 拒绝并报告 `PROGRAM_DISCOVERY_UNAVAILABLE`。远端定向发现与操作委派另按[实施计划](../development/2026-12-15-embedded-workbench-execution.md)验收。
