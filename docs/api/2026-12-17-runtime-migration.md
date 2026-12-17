# Agent Runtime 旧任务预览与离线迁移

## 接口元信息

| 项目 | 内容 |
| --- | --- |
| 接口标识 | `GET /api/runtime/migration` 和 Server `--runtime-migration` 离线命令 |
| 用途 | 检查旧任务，在指定副本演练备份、导入、核对、切换及整组回退 |
| 调用方 | 本机管理工具、验收脚本 |
| 提供方与维护方 | Yunfeng Server 的运行时存储模块 |
| 环境与 Base URL | 普通本机 Server，`http://127.0.0.1:<已绑定端口>` |
| 稳定性与引入版本 | 实验性，应用 `0.1.0`，响应版本 `1` |
| 认证与格式 | 普通 HTTP 沿用本机进程与浏览器来源校验。命令要求本机文件权限和目录独占权，标准输出为单行 UTF-8 JSON |

## 请求

| 字段 | 位置 | 类型 | 必填 | 默认值 | 约束 | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| `Origin` | header | string | 否 | — | 本机前端来源 | 浏览器自动设置，命令行可省略 |

无路径参数、查询参数或请求体。不能在请求中指定其他数据目录。预览无需幂等键。

离线命令只处理明确指定的本机隔离副本。启动前停止该副本的服务。HTTP 不提供迁移写入接口。

| 字段 | 位置 | 类型 | 必填 | 默认值 | 约束 | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| `YUNFENG_DATA_DIR` | 当前进程环境 | string | 是 | 无 | 已存在的绝对目录 | 与下方目标完全一致，拒绝默认个人数据目录 |
| `--migration-dir` | 参数 | string | 是 | 无 | 与实际目录一致，不能是链接 | 不创建、替换或重命名该目录 |
| `--runtime-migration` | 参数 | string | 是 | 无 | `preview`、`backup`、`import`、`compare`、`switch`、`rollback` | 每次进程只执行一个步骤，不启动监听 |
| `--expect` | 参数 | string | 除预览外必填 | 无 | `sha256:` 加 64 个小写十六进制字符 | 使用同一批次第一次预览的摘要，回退也使用该摘要 |

## 响应

成功返回 HTTP 200。列表为空表示未发现旧任务。单项失败也返回 200，调用方应逐项核对。

| 字段 | 类型 | 必定返回 | 约束 | 说明 |
| --- | --- | --- | --- | --- |
| `version` | number | 是 | `1` | 响应版本 |
| `items` | array | 是 | 无分页 | 旧任务与隔离项 |
| `items[].id` | string 或 null | 是 | 1 至 128 个英文字母、数字、下划线或连字符 | 来源中的任务标识。无法安全取得身份时为 null |
| `items[].source` | string | 是 | `json`、`research` | 旧任务 JSON 或科研 SQLite |
| `items[].status` | string | 是 | `ready`、`isolated` | 可导入或已隔离。可导入只表示格式可读，尚未执行迁移 |
| `items[].reason` | string | 否 | 仅在隔离时出现 | 隔离原因见下表 |

命令成功时退出码为 0。下表每步均返回 `phase` 和 `digest`，后者是来源文件摘要、预览结果与规范化任务及历史共同生成的 SHA-256。计数均为非负整数。

| 命令 | `phase` | 额外字段 | 含义 |
| --- | --- | --- | --- |
| `preview` | `preview` | `items` | 沿用 HTTP 项目格式，额外检查事件与在途授权 |
| `backup` | `backed_up` | `files` | 可导入任务涉及的旧格式原件数 |
| `import` | `imported` | `count` | 暂存任务数，旧接口仍按旧格式读取 |
| `compare` | `compared` | `count`、`events` | 逐项比对通过的任务数与历史事件总数 |
| `switch` | `switched` | `count` | 已切换至新库的任务数 |
| `rollback` | `rolled_back` | `count` | 恢复旧入口读取的任务数 |

## 错误码

| 代码 | 含义 | 可重试 | 处理建议 |
| --- | --- | --- | --- |
| HTTP 403 | 浏览器来源越界 | 否 | 回到受支持的本机前端 |
| HTTP 404 | 接口或方法不支持，或仅设备站运行 | 否 | 使用普通 Server 的 GET 入口 |
| HTTP 500 | 服务无法读取预览 | 条件满足后 | 核对目录可读性与服务日志，修复后重试一次 |
| `invalid_record` | 无法解析或字段不符合约束 | 否 | 保留原件并核对可恢复备份 |
| `unsupported_version` | 存储或任务格式不兼容 | 否 | 使用兼容版本重新预览，禁止低版本写回 |
| `identity_mismatch` | 来源身份与记录中的任务 ID 不一致 | 否 | 核对备份及原始身份，不凭标题关联 |
| `superseded` | 同 ID 已登记新任务，或已有更高优先级的旧科研库记录 | 否 | 核对权威记录，避免重复恢复备份 |
| `source_blocked` | 科研库不可用，无法确认科研 JSON 是否过期 | 否 | 先修复科研库或切换到兼容版本 |
| `unreadable_source` | 来源无法读取或格式损坏 | 条件满足后 | 核对备份和本机权限，修复后重试一次 |
| `unsafe_id` | 标识格式不安全 | 否 | 核对原始身份，不能直接用目录名当作任务 ID |
| `unsafe_source` | 路径为链接或来源类型不符合要求 | 否 | 核对目录、记录和科研库是否为本地普通目录或文件 |
| `reserved_identity` | 旧快照包含新运行时或团队派工身份 | 否 | 从原始记录核对来源与授权，不继承该身份 |

离线预览还会隔离 `invalid_events`（事件损坏、身份错误、序号或游标不符）和 `needs_review`（在途工作、待批操作或仍可触发的旧授权）。隔离项保留在原处，未纳入切换。命令失败返回非零退出码和形如 `{"error":"source_changed"}` 的单行 JSON。

| 代码 | 含义与处理 |
| --- | --- |
| `explicit_copy_required`、`unsafe_source` | 目标未显式指定或目录、文件不安全。改用独立普通副本 |
| `directory_owned`、`source_open` | 同目录写者未退出或旧科研库存在未合并日志。先在副本安全关闭原写者并确保数据库一致。不能直接删除日志 |
| `unsupported_version` | 新库过新、切换标志不完整或被降级。核对完整副本及兼容程序 |
| `invalid_action`、`invalid_phase` | 动作不存在、重复导入或步骤顺序错误。核对已完成的步骤 |
| `nothing_to_import` | 没有可切换任务，先处理隔离原因 |
| `source_changed`、`backup_invalid` | 摘要缺失、来源变化或备份缺失、损坏。暂停操作并核对原件 |
| `comparison_failed`、`rollback_conflict` | 整组比对失败、切换后有新写入或关联记录。保留新旧证据，人工核对，禁止覆盖 |
| `migration_failed` | 其他本机错误。保留副本并检查权限、数据库和磁盘，禁止盲目重试 |

## 权限与安全

只面向受信任的本机用户。允许本机 HTTP、HTTPS 或 Tauri 来源，主机为 `localhost`、`127.0.0.1`、`[::1]` 或 `tauri.localhost`。来源检查不能区分同机进程的实际用户。无窗口设备站不提供此入口。

预览只返回上表字段。标题、项目路径、会话内容、审批材料和原始错误文本不进入预览。任务标识不能作为批准、接管或导入凭据。

## 行为约束

每次读取当前服务的数据目录，无筛选，不使用响应缓存。重复读取不产生导入、写回、任务启动或模型调用。对兼容记录继续使用原任务 ID 查询。隔离记录不会参与恢复。

先列科研库，后列任务 JSON。各来源按原始 ID 升序排列。同一 ID 仅由科研库提供，库中记录损坏时也不会回退到可能过期的同名备份。科研库版本不兼容或整体不可读时，预览返回一条没有任务 ID 的库级问题，普通任务单独检查。已登记的新运行时任务仍以新库为准。

请求同步返回，无独立队列、超时或自动重试约定。调用方同时发起一次读取即可。客户端断开不改变来源，等待超时后可重新查询一次。

离线命令在加载业务插件前获得同目录独占权。每次启动都会推进该副本的写入代次，预览不会改写旧任务。备份在 `migration-backups/<摘要的十六进制部分>/` 内按原相对路径存放。包含入选任务的 JSON 与已有事件文件，若有科研库记录则保留完整的旧科研库，其中可能包含隔离记录。备份含原始私有内容，需与来源同等保护。此操作不备份整个工作区，也不复制新库主文件。再次备份同批次只核验，不覆盖。

导入、比对、切换、回退均重验原件与备份。切换前再次逐项比对，单事务提交任务与事件并将新库升级至版本 2。保留原任务和会话标识及历史事件，新增运行标识并追加一条 `runtime_checkpoint`。不继承新权限。运行时只接受完整的切换记录，旧版只支持版本 1 的服务会拒绝新库。

回退只清除本批次已比对一致的新任务和事件。已有新写入或依赖时整组拒绝。最后一个生效批次回退后新库版本恢复为 1。旧任务与无关新任务保留，迁移记录继续保留。同一批次不重复导入，重复演练使用新的隔离副本。各步均同步执行，无后台自动重试或自动回退。

## 调用示例

在当前 Server 的同源页面执行以下请求。

```js
const response = await fetch("/api/runtime/migration");
const preview = await response.json();
```

当目录含一个正常任务和一个过新任务时，返回示例如下。

```json
{
  "version": 1,
  "items": [
    { "id": "task-a", "source": "json", "status": "ready" },
    { "id": "task-b", "source": "json", "status": "isolated", "reason": "unsupported_version" }
  ]
}
```

在仓库根目录的新 PowerShell 会话中，仅对已准备好的隔离夹具运行。示例要求先设置 `YUNFENG_FIXTURE_DIR` 为夹具数据目录的绝对路径。逐步检查输出，确认比对的任务和事件数与预期相同后才手动执行切换。不要将任何变量指向日常目录。

```powershell
$env:YUNFENG_DATA_DIR = $env:YUNFENG_FIXTURE_DIR
function Invoke-YunfengMigrationStep([string]$Step, [string]$Digest) {
    $options = @("--runtime-migration", $Step, "--migration-dir", $env:YUNFENG_DATA_DIR)
    if ($Digest) { $options += @("--expect", $Digest) }
    $result = pnpm --dir server exec tsx src/index.ts @options
    if ($LASTEXITCODE -ne 0) { throw $result }
    $result | ConvertFrom-Json
}
$preview = Invoke-YunfengMigrationStep preview
$preview.items
```

核对隔离项并保留 `$preview.digest` 后逐步执行。

```powershell
Invoke-YunfengMigrationStep backup $preview.digest
Invoke-YunfengMigrationStep import $preview.digest
Invoke-YunfengMigrationStep compare $preview.digest
```

比对通过后在同一会话切换。核对任务和事件后关闭该副本的服务，再按需演练回退。

```powershell
Invoke-YunfengMigrationStep switch $preview.digest
Invoke-YunfengMigrationStep rollback $preview.digest
```

## 兼容性与变更记录

2026-12-17 新增只读预览与隔离副本离线迁移。原任务接口保留。客户端需容忍新增响应字段和隔离原因，遇到未知原因时不应继续自动处理。对应[架构设计 Q58、Q126](../design/2026-12-17-agent-runtime-spec.md)及[执行计划 RT-04、DW-12、OPS-02](../development/2026-12-17-agent-runtime-execution.md)。
