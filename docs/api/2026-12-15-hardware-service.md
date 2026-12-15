# 原生硬件服务和本机状态接口

## 接口元信息

| 项目 | 内容 |
| --- | --- |
| 接口标识 | `GET /api/hardware/status` 和 `yunfeng-hardware` 标准流协议 v1 |
| 用途 | 查询本机硬件进程版本与能力 |
| 调用方 | 云枫本机客户端调用 Server，只有托管 Server 写入子进程的 stdin |
| 提供方 | Server 与独立 Rust 进程 |
| 维护方 | 云枫嵌入式工作台 |
| 稳定性 | 实验性，0.1.0 开发版 |
| 环境与认证 | HTTP 回环服务，状态只读。Rust 进程无网络监听 |
| 格式 | HTTP 返回 application/json，私有流为 UTF-8 单行 JSON，以 LF 结束 |

## 请求和响应

Server 启动参数 `--hardware-bin` 接受受信安装位置的绝对可执行文件路径。HTTP GET 无参数，不接受客户端指定的程序位置。成功时 HTTP 200 返回下表中 result 的内容。

无窗口设备端以 `--port 0` 请求系统分配空闲的回环端口。监听就绪后，Server 在 stdout 的 `PI_SERVER_READY <port>` 中报告实际端口，固定端口启动沿用原有通知格式。

| 字段 | 位置 | 类型 | 必填 | 约束与含义 |
| --- | --- | --- | --- | --- |
| id | 标准流请求与回复 | string | 是 | 请求关联号，1–96 个 ASCII 字母、数字、点、短横线、下划线或冒号。无法识别请求时回复 null |
| action | 请求 | string | 是 | 首次握手使用 hello |
| protocol | 握手请求 | integer | 是 | 当前为 1 |
| result.protocol | 成功回复 | integer | 是 | 当前为 1 |
| result.version | 成功回复 | string | 是 | 程序版本 |
| result.capabilities | 成功回复 | string[] | 是 | 当前可用能力标识列表，可为空 |
| error | 失败回复 | string | 是 | 稳定错误码，HTTP 失败只返回此字段 |
| supported | 标准流版本不符回复 | integer | 版本不符时 | 支持的协议版本 |

### 资源占用命令

仅在成功握手后的私有标准流使用。HTTP 状态接口不接受这些命令。调用方为每次新操作分配唯一 id，释放沿用原号。

| action | 请求字段 | 成功 result | 副作用 |
| --- | --- | --- | --- |
| bind | bindings 数组，每项为 resource 别名和 physical 物理通道键，均沿用 id 字符集 | bound 为绑定数 | 每次提交完整绑定，1–128 项，别名唯一。可重复或追加别名，拒绝删除和重定向。失败不留下部分绑定 |
| reserve | resource、整数 ttlMs，1–300000 毫秒 | state 为 reserved | 按绑定的物理键独占，多个别名同锁。争用时不续期、不抢占 |
| release | resource | state 为 released | 仅占用者可释放。到期、释放或进程退出后可重新申请 |
| inspect | resource 和原预留 id | state 为 reserved 或 not_held | 查询本进程当前是否仍由该操作持有，无续期 |

物理键由设备端本机绑定提供，区分大小写。不同进程必须使用相同规范键和临时目录。锁文件位于系统临时目录的 yunfeng-hardware-locks，文件名取键的 SHA-256。文件保持为空，操作系统持有的锁决定占用状态。超时使用单调时钟，输入空闲也能释放。此处只仲裁预留，设备适配器仍须校验实机身份并独占打开通道。后续长操作必须等到底层句柄安全释放。

## 设备站管理接口

CLI 使用 `--station-home` 传入所有者独占的本机绝对目录。这一模式只允许健康检查和硬件接口，不启动插件或恢复工作流。普通 Server 保留既有行为。每次启动生成新的 station.token，管理调用只接受当前凭据，禁止通过命令行、浏览器、团队消息或网关传递。仅有节点身份或成员凭据不能访问管理入口。

### GET /api/hardware/delegations

无请求体。仅 CLI 调用。请求必须使用本机回环地址和实际端口，不能附带 Origin，Authorization 使用本机设备站 Bearer 凭据。只读查询由 Server 根据本机登记确定范围，不接受客户端指定目标。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| nodeId、memberId | string | 宿主和程序成员编号 |
| delegations | array | 按创建时间降序排列，最多 100 项。初始为空 |
| delegations[].id、taskId | string | 委托与所属任务 |
| delegations[].expiresAt、revokedAt | number 或 null | 到期与撤销时间，Unix 毫秒。未撤销时 revokedAt 为空 |
| delegations[].remaining | integer | 剩余可用次数，非负 |

HTTP 200 返回当前实例摘要，403 STATION_AUTH_REQUIRED 表示来源或凭据不符，503 STATION_UNAVAILABLE 表示尚未登记或无法读取。普通任务、文件或插件路径在专用站点返回 404。委托和操作记录使用本机 station.sqlite 数据库，卸载保留。此接口只读取授权，不执行操作。

### 本机通道预留与操作回执

下列入口沿用设备站管理凭据。预留只获取系统锁。串口采集还会独占打开核验后的端口，读取原始字节。两种动作都不消费远端委托。taskId 由本机管理者指定，正式委派还须验证任务归属。

| 方法与路径 | 调用效果 |
| --- | --- |
| POST /api/hardware/operations | JSON 正文最多 4096 字节。先持久化再尝试预留。返回操作回执 |
| GET /api/hardware/operations/{id} | 查询本站当前程序的原始操作，运行中向原生进程核对是否仍持有锁 |
| POST /api/hardware/operations/{id}/cancel | 以原操作号释放。返回独立的取消响应，重复取消不会重新释放 |

提交必须给出五个公共字段。串口采集还必须明确指定波特率，额外字段被拒绝。

| 字段 | 类型 | 约束 |
| --- | --- | --- |
| id、taskId | string | 1–96 字符，首字符为 ASCII 字母、数字、短横线或下划线，其余还允许点和冒号 |
| action | string | resource.reserve 或 uart.capture |
| baud | integer | 仅 uart.capture 需要，300 至 4000000 |
| resource | string | 本机已登记别名，遵循[设备站 CLI](2026-12-15-hardware-cli.md) |
| ttlMs | integer | 1 至 300000 毫秒，计时由原生服务负责 |

```json
{"id":"run-001","taskId":"task-a","action":"resource.reserve","resource":"console","ttlMs":5000}
```

HTTP 200 操作回执包含原五个字段，以及 nodeId、memberId、state、createdAt 和 expiresAt。时间均为 Unix 毫秒，expiresAt 为预计到期值。session 为进程代次，reason 为失败原因，cancel 为已请求的取消结果。三者按实际阶段返回。管理客户端按宿主、程序和操作号查询。相同请求重复提交返回原记录，同号不同参数返回 409 OPERATION_CONFLICT。

| state | 可核对的含义 |
| --- | --- |
| dispatching | 本机已登记，原生结果未回填。重启时转为 unknown |
| running | 已确认占用。进程代次变化或站点重启时转为 interrupted |
| succeeded | 原生进程已确认预留期结束，仅适用于通道预留 |
| cancelled | 已收到释放回执 |
| failed | 原生进程拒绝预留，例如 RESOURCE_BUSY |
| unknown | 结果无法确认，保留原号，不能自动重发 |
| interrupted | 先前进程中持有的预留已中断，无自动重建 |

取消响应为 nodeId、memberId、id 和 cancel。released 表示收到原生释放确认，pending 表示正在处理，finished 表示原操作已经结束，unknown 表示无法确认。400 INVALID_OPERATION 表示输入不合法，404 NOT_FOUND 或 RESOURCE_UNKNOWN 表示无此操作或别名，503 STATION_UNAVAILABLE 表示无法读取或保存站点记录。

## 权限与行为约束

本机 GET 检查 Host 和浏览器 Origin，允许本机开发页面、Tauri 本地页面及无 Origin 的本机调用。状态只返回版本与能力名，不发布设备身份。来源检查不能授予任何硬件操作权。HTTP 查询会按需启动一个进程，并发查询共用握手。未配置时不从 PATH 搜索。

标准流单帧含换行最多 64 KiB。握手等待上限 5 秒。进程退出后丢弃本轮状态，新查询重新握手。Server 关闭输入后原生进程退出，未完成的最后一行不会执行。现阶段没有设备写入或长操作。进程可用不等于设备就绪。

## 错误码与处理

| 入口 | 错误码 | 原因和恢复 |
| --- | --- | --- |
| HTTP 403 | LOCAL_ONLY | 检查回环地址与页面来源 |
| HTTP 503 | HARDWARE_NOT_CONFIGURED | 由安装者配置绝对路径并重启 Server |
| HTTP 503 | HARDWARE_UNAVAILABLE | 未安装、进程退出或通信异常。恢复后重新查询 |
| HTTP 503 | HARDWARE_TIMEOUT、INVALID_RESPONSE | 握手超时或返回不符合约定。核对程序版本 |
| 标准流或 HTTP 503 | PROTOCOL_MISMATCH | 升级到相同协议，重新握手 |
| 标准流 | HELLO_REQUIRED、UNSUPPORTED | 先握手再调用支持的命令 |
| 标准流 | INVALID_REQUEST、FRAME_TOO_LARGE | 修正字段、编码或长度。丢弃至当前行尾后可继续 |
| 标准流 | INVALID_BINDINGS、RESOURCE_UNKNOWN | 检查重复、未知或已经登记的绑定，禁止自动换目标 |
| 标准流 | RESOURCE_BUSY | next 为 wait_for_release。owner 为本进程占用操作号，其他进程占用时为 null |
| 标准流 | NOT_OWNER、LOCK_UNAVAILABLE | 非当前占用者或无法建立进程锁。核对原号或临时目录状态，不继续设备动作 |

## 调用示例

```json
{"id":"op1","action":"hello","protocol":1}
```

```json
{"id":"op1","result":{"protocol":1,"version":"0.1.0","capabilities":["resource.reserve","resource.release","resource.inspect"]}}
```

```jsonl
{"id":"setup","action":"bind","bindings":[{"resource":"console","physical":"usb:fixture:1"},{"resource":"loader","physical":"usb:fixture:1"}]}
{"id":"capture","action":"reserve","resource":"console","ttlMs":5000}
{"id":"flash","action":"reserve","resource":"loader","ttlMs":5000}
{"id":"capture","action":"release","resource":"console"}
```

## 兼容性与变更记录

2026-12-15 新增本机状态与标准流握手，随后兼容追加资源绑定与占用动作。未配置硬件进程时既有 Server 功能继续可用。回归见[跨栈测试](../../tests/README.md)。

## 任务和程序的关联

HW-08 引入实验性本机 JSON 接口，由普通任务 Server 提供。设备站拒绝访问。开发和科研任务可在程序成员详情建立关联。关联仅保存定位信息，不能作为硬件委托、在线证明或操作依据。桌面端使用当前可见任务与可见程序的交集，任务标题只从已有任务快照读取。

| 方法与路径 | 参数及权限 | 成功响应与副作用 |
| --- | --- | --- |
| GET `/api/hardware/workspaces/{taskId}` | 本机未归档任务，标识为 1–128 个字母、数字、短横线或下划线 | 200，返回 version 为 1、programs 为宿主与成员对象数组。旧任务返回空列表，不写磁盘 |
| POST 或 DELETE `/api/hardware/workspaces/{taskId}/{nodeId}/{memberId}` | 两个小写 UUID，Content-Type 为 application/json，无需请求体 | 200，按宿主和成员组合添加或解除，幂等。返回完整关联列表，不修改团队和任务执行状态 |
| GET `/api/hardware/related/{nodeId}/{memberId}` | 同上，按完整实例身份查询 | 200，taskIds 为本机未归档关联任务 ID 数组。有记录不可读时附 incomplete 为 true。无写入 |

关联项只有 nodeId 和 memberId 字符串。每个任务最多 128 项，存于对应任务目录下的 `embedded/programs.json`，原子替换。删除关联保留历史证据。使用 `?task=<任务>&view=embedded&node=<宿主>&program=<成员>` 定位时，两项身份必须同时匹配，不按名称替换。

错误体为 error 字符串。403 LOCAL_ONLY 表示来源、宿主或写入类型不符，设备站返回 403 STATION_AUTH_REQUIRED。404 WORKSPACE_NOT_FOUND 表示目标不存在、已归档或路径不合法。409 WORKSPACE_FULL 表示容量已满，409 WORKSPACE_UNAVAILABLE 表示存储不可用、记录损坏或版本未知。保留未知版本文件，禁止旧客户端覆盖。

## Windows 串口识别与连接

HW-09 在 Windows 声明 `uart.list` 和 `uart.open`。驱动能力与设备当前可用性分别核验。普通 HTTP 状态接口只返回能力名。程序登记、查看和建立工作台关联都不会打开串口。

| 入口 | 请求与权限 | 响应和副作用 |
| --- | --- | --- |
| 私有标准流 uart.list | 握手后传 id、action | 返回 result.ports，最多 128 条。每项 port 为当前 COM 名称，fingerprint 为稳定身份和位置的 SHA-256 小写十六进制摘要，无法核验为 null。不打开设备 |
| 设备站 GET `/api/hardware/ports` | 仅管理凭据，无 Origin，已登记实例 | 200 返回 nodeId、memberId、ports。将同名或重复摘要置为 null。认证失败 403 STATION_AUTH_REQUIRED，程序、平台或驱动不可用 503 UART_UNAVAILABLE |
| 私有标准流 uart.open | id 必须是现有预留操作号，action、resource 别名、baud 整数 300–4000000，拒绝额外字段 | 先枚举比对，独占打开，设置 8N1 和波特率，再次核对。成功返回 result.state 为 connected 和 baud。release、预留到期或进程结束释放句柄。无写入命令 |

绑定摘要使用 UTF-8 紧凑 JSON 数组 `[identity,location]`。identity 取有[唯一标识](https://learn.microsoft.com/en-us/windows-hardware/drivers/install/instance-ids)的设备实例，复合 USB 接口可用同 VID/PID 的直接父设备序列与接口标识组合。location 取[首个设备位置路径](https://learn.microsoft.com/en-us/windows-hardware/drivers/install/devpkey-device-locationpaths)。缺项拒绝。COM 号只供首次登记时选择，连接按摘要复查。打开端口可能影响驱动控制线，实机复核板卡复位行为后再验收。

私有失败码包括 INVALID_REQUEST、RESOURCE_UNKNOWN、NOT_OWNER、LEASE_EXPIRED、RESOURCE_BUSY、DEVICE_ABSENT、DEVICE_MISMATCH、DEVICE_AMBIGUOUS、TOO_MANY_PORTS 和 UART_UNAVAILABLE。独占失败或系统拒绝访问均按 RESOURCE_BUSY 处理。清单非空却没有符合绑定的设备时报告 DEVICE_MISMATCH，不据此判断设备已被替换。

## 串口快照与游标

HW-10 在 Windows 声明只读 `uart.read`。限已握手的私有标准流。在 `uart.open` 成功后按原操作 id 和 resource 读取，after 取上次 cursor，首次取 0。轮询与界面刷新解耦。驱动按 [Win32 非阻塞读取](https://learn.microsoft.com/en-us/windows/win32/api/winbase/ns-winbase-commtimeouts)配置，空闲时约每 2 毫秒检查一次，不保证实时性。无新字节时返回空数组。

| result 字段 | 类型与含义 |
| --- | --- |
| rows | 最多 4 条，每条最多 1024 个原始字节。每通道仅缓存最近 256 条，未主动录制时不写文件 |
| rows[].seq、timeUs | 从 1 递增的批次号和进程内单调时钟微秒数。跨进程不可直接比较 |
| rows[].hex、text | 原始字节的小写十六进制串与增量 UTF-8 解码。跨批字符在补齐后显示，非法序列显示替代字符。原始字节始终保留在对应批次中 |
| cursor、gap | 返回的最后一个批次号，空批次沿用 after。gap 为从 after 到首条返回记录之前被覆盖的批次数，不含驱动层无法观测的丢失 |
| disconnected | 底层读取出错时为 true。仍可读取缓存，禁止原地重连，须释放后按新操作重新核验 |

重复读取相同游标不会重复消费或解码缓存。无权读取返回 NOT_OWNER，只有预留而未连接返回 NOT_CONNECTED。缺少有效非负整数游标返回 INVALID_REQUEST，超前游标返回 INVALID_CURSOR。断线后直接再次打开返回 UART_DISCONNECTED。释放、过期和进程退出清除本通道缓存。

## 本机串口采集与桌面读取

设备站管理者显式启动 `uart.capture`，必须指定 uart 类型资源。回执还包含 baud。采集失败会尝试释放预留，结果不确定时记录 unknown。取消、超时或进程重启后原操作不可继续读取，不会自动重开。任务只保留操作回执。采集到期表示占用结束，不能证明已收到有效数据。

| 调用方与 GET 路径 | 成功响应 |
| --- | --- |
| 设备站管理端 `/api/hardware/operations/uart/{taskId}` | 当前程序、任务和进程代次下运行中的 channels，最多 128 项，每项含 id、resource、baud |
| 设备站管理端 `/api/hardware/operations/{id}/uart/{taskId}/{after}` | 按原号、任务和游标读取，返回 id、resource 以及串口快照的 rows、gap、cursor、disconnected |
| 桌面 `/api/hardware/workspaces/{taskId}/{nodeId}/{memberId}/uart` | 返回已关联的本机实例或直接配对的远端实例中该任务可读的通道 |
| 桌面 `/api/hardware/workspaces/{taskId}/{nodeId}/{memberId}/uart/{id}/{after}` | 同上方采集快照。调用前后核对关联仍在，访问失效时停止读取 |

响应均附 nodeId、memberId、taskId，禁止缓存。游标为最多 15 位十进制非负整数。桌面使用现有任务标识，任务程序关联规则同前。无匹配或已失效返回 404，越权来源或未提供管理凭据返回 403，站点不可用返回 503。

普通任务 Server 以 `--read-station <可信本机设备站绝对目录>` 显式开启只读连接。只使用本机运行记录中的回环端口，校验宿主、程序和任务，不转发重定向，不向页面提供管理凭据。该选项仅用于同一操作者控制的本机两个进程。关闭视图只解除订阅，暂停滚动保留当前画面并继续接收。

## 串口选区与本机录制

以下接口由普通任务 Server 提供，路径相对 `/api/hardware/workspaces/{taskId}`。沿用任务可见性和工作台写入来源检查，归档任务及无效任务返回 404。保存和采集期间复核实例关联。只在工程师选段或主动录制后向任务目录写入原始数据，不自动加入对话和模型请求。

| 方法及相对路径 | 请求与成功响应 |
| --- | --- |
| POST `/{nodeId}/{memberId}/uart/{operation}/clips` | JSON 仅含 from、to、label。首尾批次均包含，最多连续 256 批。按指定游标重新向设备站读取并返回 clip 元数据 |
| POST `/{nodeId}/{memberId}/uart/{operation}/record` | JSON 仅含 label 和 maxBytes（1 至 8388608 的整数）。从最早可读批次开始，返回 recording 元数据，检查 state 与 reason 确认是否仍在录制 |
| GET `/evidence` | items 为片段和录制元数据，按创建时间倒序排列 |
| GET `/evidence/recordings` | items 仅含录制元数据，供通道核对状态 |
| GET `/evidence/{id}` | 活动录制返回当前元数据。结束后校验摘要并附 rows，行含 seq、timeUs、text、hex。离线回放不访问设备 |
| POST `/evidence/{id}/stop` | 空对象。返回停止后的录制元数据，重复停止保留原结果。不取消采集 |

标记最长 120 个 UTF-16 码元，去空白后非空。元数据包括 version 1、id、kind、label、taskId、nodeId、memberId、operation、resource、decoder（utf8-v1）、createdAt（毫秒）、from、to、firstUs、lastUs。clip 的 digest 是元数据和 rows 的 SHA-256。recording 还含 maxBytes、bytes、gap、state（recording 或 stopped），正常落盘结束时 digest 为 JSONL 原始字节的 SHA-256。首次读取前已丢失的批次也计入 gap。摘要用于发现损坏，不认证来源。

每任务最多各 128 条片段与录制。录制预算总共 64 MiB，包含活动预留，单进程同时最多 8 条，同一操作不重复启动。界面离开后任务 Server 继续录制。停止原因包括 manual、capacity、storage、changed、unlinked、unavailable、disconnected。重启遗留的未完成录制显示 interrupted，缺少有效摘要时不能作为完整录制回放。未提供自动清理或覆盖。硬件进程按同一操作号排队，所有操作合计最多 32 个在途请求。

非法参数返回 400，来源或证据不存在返回 404，选区缺失、录制冲突或完整性异常返回 409，站点不可用可能返回 503，超出配额或写入失败返回 507。旧任务无证据目录时返回空列表。

## 任务内证据问答

普通任务 Server 在 `/api/hardware/workspaces/{taskId}/diagnosis` 下提供以下 JSON 接口，继承本机访问检查、任务隔离与归档限制。开发及科研共用，每次须显式授权。只使用任务明确指定且处于可用范围的 Pi 模型，无模型时先选择模型。问答不改变任务目标，不使用普通对话上下文、工具、扩展或自动重试。

| 相对路径 | 请求 | 成功返回 |
| --- | --- | --- |
| POST `/preview` | evidenceId、from、to、question。问题最多 512 个 UTF-16 码元，起止批次必须存在，跨度最多 256 批 | ticket、expires、provider、modelId、本地 citation 和实际发送的用户消息 payload。无模型推理 |
| POST `/ask` | 上述四字段加 ticket 和 approved，后者必须为 true | id、taskId、createdAt、provider、modelId、question、citation、answer |
| POST `/revoke` | ticket | revoked 为 true。撤销未发出的预览，已发出则请求中止并拒绝迟到结果。无法收回服务商已收到的数据 |
| GET `/history` | 无 | items 为当前任务最新在前的本地问答，最多 128 条，旧任务默认为空 |

payload 上限 16 KiB，包含问题、批次范围、解码版本、缺失批数与每批的序号、时间和文本。SDK 另有固定诊断指令和协议字段。不外发证据标签、路径、原始十六进制、其他批次或任务身份。进程内最多 128 份预览，五分钟有效，一次提交消耗一份。发出前复核任务、服务商、模型、API、目标地址、选区、内容和问题。变更后重新预览。诊断请求限时 60 秒。

本地引用由 Server 绑定原 evidenceId、实例、操作号、通道、解码器、摘要、序号和时间范围。模型仅输出 observed、hypothesis、unknown、verify 四段文本，每段最多 2048 个 UTF-16 码元。历史保存在本任务 embedded/diagnosis.json（版本 1），不把模型文本解释成操作或验收。

无效参数 400，缺少有效预览或未批准 403，任务或接口不存在 404，中止或超时 408，模型未选或工作台不可用 409，区间无效或内容过大 422，预览过多 429，模型不可用或输出无效 502，历史容量或写入失败 507。网络中断导致结果不明时先查历史，不自动重发。

## 设备站管理端委托

以下请求走设备站 Server 的本机管理凭据检查，不接受浏览器来源、普通任务请求或移动 Gateway。签发和使用前通过本机团队控制入口复核当前所有者及启用状态，目标固定为本机登记的 Program。仅允许已启用的 human 或 agent 成员。非本机来源必须存在直接配对，以指纹和代次摘要绑定。管理端 invoke 固定使用本机所有者身份，远端传输另行接入。

| 方法及路径 | 契约 |
| --- | --- |
| POST `/api/hardware/delegations` | JSON 含 callerNodeId、callerMemberId、project、taskId、resource、action、ttlMs、maxMs、count。仅 uart.capture 额外要求 baud。返回 nodeId、memberId、delegation |
| GET `/api/hardware/delegations` | 在原摘要内追加调用成员、项目、所有者和动作范围等字段，保留 id、taskId、expiresAt、remaining、revokedAt。物理指纹与信任代次摘要不返回 |
| POST `/api/hardware/delegations/{id}/revoke` | 空 JSON 对象。返回程序标识和撤销后的 delegation，重复撤销不更改时间。停用的程序仍可撤权 |
| POST `/api/hardware/invoke` | 预留或串口采集参数附 delegationId、project。操作回执追加 delegationId、project、callerNodeId、callerMemberId |

项目与任务为 1 至 96 位字母、数字、下划线或短横线，委托资源按登记别名绑定物理身份摘要。有效时长 1 至 86400000 毫秒，单次上限不超过 300000 毫秒或总期限，次数 1 至 1000。首批只接受 resource.reserve、uart.capture，后者波特率固定在 300 至 4000000 内。尚未授权发送和烧录。设备站在原 SQLite 表内保存 scope，不改变旧操作格式。失效或范围不匹配返回 403 DELEGATION_DENIED，操作号冲突返回 409 OPERATION_CONFLICT，站点存储或服务故障返回 503。撤销阻止新动作，已受理的采集可通过 cancel 单独取消。

## 扣次与发送模板

发起时验证操作号、委托、任务、项目、实例、物理资源摘要、动作、参数和时限。账本将首次受理和条件扣次放入同一事务，剩余时间不足以覆盖申请时长时拒绝。相同委托和操作号同内容返回原回执，内容变化返回 409。受理后下发失败或未知不退还次数，禁止自动重放。撤销、过期或余量不足时不再接受新号。

委托 POST 新增 uart.send 和 can.send，使用 template 对象取代顶层 baud。仅存规范化的 templateDigest。管理端 POST `/api/hardware/check-send` 接受 delegationId、project、taskId、resource、action、template。仅校验本机所有者的未过期委托。返回 nodeId、memberId、matched、executed 和 remaining。超范围返回 403，无物理副作用，实际发送不得沿用预检结果跳过重新核验。

- uart.send 模板精确匹配 baud 与 hex，允许 1 至 256 字节。
- can.send 模板精确匹配 bitrate、extended、canId 与 hex，当前预检支持 125000、250000、500000、1000000，限普通数据帧 1 至 8 字节。布尔值 extended 区分 11 位与 29 位标识，参见 [PEAK 帧类型说明](https://www.peak-system.com/documentation/API/PCAN-Basic.Net/html/083d317e-8df1-864f-60be-04065d27d6ff.htm)。
- hex 必须为整字节连续十六进制，不区分大小写，不接受额外字段、周期参数或通配符。目前无发送执行入口。

## 团队定向程序请求 v1

在带直接信任扩展的节点内复用既有双向证书 TLS。节点通过本机 `POST /v1/local` 的 programTransport 操作接入，仅限团队控制凭据。成员普通消息、关系管理授权和共享文件均不参与传输。

| method | 输入与返回 |
| --- | --- |
| send | peer、program、request。调用成员从本机所有者登记解析。检查参与者、团队和直接信任，将请求发往指定节点。成功返回临时 key 和 pending，尚不表示设备执行 |
| take | 仅设备站本机控制方轮询。返回 pending 及可用时的 key、发起 nodeId、memberId、generation、program、request |
| reply | 设备站将 key 与 result 写回尚未答复的队列项。成功返回 stored |
| poll | 发起站按 peer、program、key 查询，校验发起成员和配对代次，返回 pending 或取走一次 result |

TLS 信封 op 为 program，含 v、method、id、caller、target、team、program、generation 和 request 或 key。两端匹配证书、目标、团队、成员归属及启用状态。接收方按同一对端、调用者、目标和代次返回，仅保留内存队列 20 秒，每节点最多 64 项，每对端最多 24 项，定向请求和单次结果各限 128 KiB。旧版本不提供降级入口。

设备站 CLI 将 take 结果交给本机管理接口 `POST /api/hardware/peer`，由设备站再次核对配对代次和委托。响应含 nodeId 与 result（status 和 body）。request.method 为 invoke 时参数与本机受托调用一致，operation 和 cancel 只接受 id、taskId、delegationId。拒绝时内部状态为 403，内容冲突为 409。发起站核实目标宿主、程序、任务和编号。服务中断或回执丢失时按原号查询设备站持久账本，不把临时队列当作完成记录。

## 定向文件与缺块查询

沿用直接配对及设备站委托。artifact.receive 委托额外指定 bytes 和 digest，限制为一次、1 至 16777216 字节，摘要为 64 位小写十六进制 SHA-256。程序信封 request 的 put 和 transfer-status 都需要 id、delegationId、taskId、project、resource。put 另带 bytes、digest、index、chunkDigest 和 content。每块原始长度为 49152 字节，尾块按剩余长度，编号从 0 起，逐块 SHA-256 和规范 Base64。禁止指定设备站文件路径。

设备站核对直接信任代次、成员、程序和授权。首个合法块与扣次共同登记，返回含 missing 序号的 receiving 回执。同号同内容可补传，已写块冲突返回 409，非法内容、越权和撤权后写入返回 403。最后一块到达后按序重新核对长度与总摘要，回执为 succeeded 或 failed。站点私有 artifacts 目录以委托号和分块编号存储，不进入团队共享、广播或模型输入。保留到站点所有者清理，当前未自动回收。

## 只读远端串口

工作台沿用原有串口列表和按操作号、游标读取的 GET。目标宿主与本机站不同，任务 Server 通过 --read-station 指定的本机节点发起定向请求。channels 只带 taskId，read 额外带 id 和非负整数 after。设备站只返回直接信任代次、发起成员、任务、实例及有效委托均相符的采集。读后再次检查撤权，关联解除或授权失效返回 404。不可达返回 503，刷新通道后按旧游标继续。最多同时拉取 8 个不同来源或游标，同一在途请求共用一次结果，单次最多 4 批，超时 3500 ms。

远端回执带设备站系统时间 stationMs。任务端只返回校验过的通道、批次及 clock。offsetMs 为设备站相对本机请求中点的毫秒差，uncertaintyMs 为往返时间一半向上取整再加 1 ms。该值是通信估计，不覆盖系统时钟跳变。timeUs 仍为硬件进程相对时间，缺批按 gap 标记。

## 委托撤销回执

程序信封 request.method 为 revoke 时只接受 taskId、delegationId 和与 delegationId 相同的 id。要求原始调用成员、直接配对代次、目标程序、设备所有者及任务全部相符。重复请求保留首次撤销时间。成功返回原标识、callerNodeId、state=revoked 与 revokedAt。确认未到达前，发起端保留 pending 并拒绝继续提交。该请求仅撤销调用者自己的委托，不允许扩大授权。

两端撤权共用设备站账本，先禁止新动作，再取消正在运行的预留与采集。处理中才发现撤权的操作在取得资源后立即释放。资源释放是否成功须按原操作号另查，不能根据撤权回执推定已停止。

## 有序执行

sequence 委托在设备站登记固定 id 与 steps。每步使用单独操作号，限定一个资源，继承委托中的任务及项目。当前只接收 resource.reserve、uart.capture。顺序即依赖关系，任一前置非成功时停止。设备站对规范化清单计算 SHA-256，返回 sequenceDigest。定向 request.method=sequence 仅接受 id、taskId、delegationId 和 digest。摘要错误、步骤不完整、超出预算、编号重复或授权不符均不得开始。

受理回执包含 steps 编号数组、sequenceDigest 和当前执行的 current（启动前可缺省）。设备站在各步骤前复查本地直接信任、成员、物理绑定、授权、期限和可用次数。每步下发前单独记账扣次。同号复查不重新执行。撤权或取消停止后续步骤，设备站重启后原运行中清单为 interrupted，无法确定的单步下发保留 unknown。实际发起机掉线与设备站重启语义不同。

## Agent 委派和任务结果

仅普通任务 Server 可通过 --agent-station 指定本机受信站目录。程序成员必须已关联到当前任务。发起站保存 assignments/task-{任务号}.json，绑定本机节点、启用的 Agent、信任代次、目标实例、操作号、委托与清单摘要。受信节点控制接口 programTransport 增加 agentSend 和 agentPoll，除 send 和 poll 的参数外必须提供本机 agent 与 generation，两种方法拒绝降级为所有者。设备站保留原有授权检查。

| 入口 | 权限、输入与结果 |
| --- | --- |
| 开发工具 app_hardware | 按 Pi 会话查任务，显式工具列表必须包含该工具。只接受 action 为 submit 或 status。提交仅启动事先分配的清单，并按原号查询，单次工具上限 310 秒。status 只查一次。任务非运行中、字段越权、身份或委托异常时拒绝 |
| 科研 hardware 步骤 | 仅接受 action、观察所得的 id 和 digest。计划需完整审批，不继承命令权限。审批与设备委托均有效时经 execute 执行，按原任务、作业、阶段复核。仍用实验报告独立验收 |
| GET /api/hardware/workspaces/{taskId}/{nodeId}/{memberId}/operations | 普通本地任务入口，只读当前关联实例的最近 128 份清单回执，返回 items。未关联或归档为 404。各项只含 taskId、nodeId、memberId、agentId、id、digest 和 state。任务 SSE 的 task_updated 附带同一 hardware 摘要 |

HARDWARE_FORBIDDEN 拒绝新增操作，HARDWARE_RESULT_UNKNOWN 表示未取得有效回执。超时、取消等待和链路错误都不能证明设备未执行，也不会触发重新下发。设备站可能按已批准清单继续执行，要求立即阻止后续步骤时须在设备站撤权。工作台只显示最近收到的结果。

## 按项目接收固件

firmware.receive 授权限定 board、recipeDigest 和已绑定的板卡资源，可按不同构建号多次使用。put 在原有分块字段上增加 manifest，含 version=1、id、taskId、project、board、recipeDigest、revision、changes、marker、toolDigest、files。files 每项只有 name、address、bytes 和 digest。按地址升序连续拼接产物字节，分块序号沿用定向文件协议。设备站复核板型、范围、不重叠地址、构建号、配方及摘要，完成后按每个镜像的长度和摘要再校验。工作目录、命令及其他工程文件不发送。

首个合法块按构建扣一次，后续同号须匹配已受理的整份清单和摘要。歧义或内容不符返回 403 或 409，最终分件不符标记 failed。成功只代表传输完成。配方来源依赖受信发起站，不能防止该电脑上本身拥有管理权限的人伪造构建。实际写入需要独立授权。

## 独立烧录进程

设备站专用 yunfeng-hardware --program 从私有标准输入读取一份不超过 64 KiB 的 JSON，标准输出只回传状态。必须使用独立可信目录，工具、工作目录和物理标识来自设备站本机配置。调用者不得转发任意程序路径。作业含 tool、toolDigest、locks（板和接口指纹）与 profile。进程持有跨进程独占锁，Windows 下保持镜像及工具的只读文件句柄，写入前重算摘要。目录内以 image-0.bin 起的连续编号提供镜像。工具输出不回传，单次调用监控 180 秒或 4 MiB 上限，中断后写入结果按未知处理。

profile 包含 board、serial、uid、capacity（字节）、files（按地址排序的 address、bytes、digest）。输出 state 为 succeeded、failed 或 unknown，附 stage、失败时的 reason 及成功时的 verified。prepare、identify、write、verify、reset、restore 分别表示准备、识别、写入、校验、复位和端口恢复。工具复位完成仍须另取启动证据。

- STM32F407 参考板固定 ST-Link/SWD、512 KiB 或 1 MiB，单个起始地址 0x08000000 的镜像。serial 为 ST-Link 序列号，uid 为按地址升序读出的三个 32 位十六进制字拼接。按 [ST 的 RM0090](https://www.st.com/resource/en/reference_manual/rm0090-stm32f407-advanced-armbased-32bit-mcus-stmicroelectronics.pdf) 检查设备族、容量和 UID。同一族可能包含多个型号，确切板型由所有者登记。按 [OpenOCD 适配器配置](https://openocd.org/doc/html/Debug-Adapter-Configuration.html) 和 [写入及校验](https://openocd.org/doc/html/Flash-Programming.html) 在同一工具会话重新检查身份，拒绝缺失阶段标记。
- ESP32-S3 使用 [esptool 命令](https://docs.espressif.com/projects/esptool/en/latest/esp32s3/esptool/basic-commands.html)。serial 为登记串口指纹，uid 为芯片 MAC。使用布局固定的 3 至 8 个镜像，从地址 0 开始，按 4 KiB 对齐。执行 read-mac 后分别 write-flash 和 verify-flash，阶段间重新枚举。换口或身份不确定时拒绝继续。

## 设备站写入

本机管理凭据 POST `/api/hardware/delegations/profile` 接收 resource、profile（字段见[命令行](2026-12-15-hardware-cli.md)）。仅当前设备所有者在启用的 Program 下登记。成功返回 nodeId、memberId、resource、board。配置、工具绝对路径和物理指纹仅存设备站。拒绝返回 DELEGATION_DENIED。

programTransport 定向请求 method=flash，携带 id、taskId、delegationId、project、resource、buildId。只接受 firmware.flash 委托，需与 firmware.receive 成功回执同板、同配方、同调用者与配对代次。复验分件与总摘要后按原子事务扣一次并落下发意图。相同 id 重取原回执，冲突返回 409。仅本机可信配置生成工具参数。开始后按工具结束点返回，异常中断记 unknown。回执包含 buildId、digest、board、stage、state、verified 和可选 reason。占用同一串口的独立采集只允许同任务同工程同成员交接，原操作结束后产生 gap.from 和 at，原授权仍有效且身份复核成功才在原剩余时长内恢复，记录 resumeId、resumedAt。

仅在确认校验和复位成功后，按板级配置独立开启最长 5 秒的被动串口采集，受操作截止时间和撤权限制。boot.state 取 passed、failed 或 unverified，分别表示本轮完整行匹配、同格式但版本不同、未取得可用证据。只保留通道、判定时间、序号、单调时标和匹配行摘要或缺证原因，不回传未选日志。工具退出与新开串口之间可能漏掉短暂启动输出，这种情况不能判为通过。

## 经典 CAN 私有标准流

Windows 使用系统目录的 PCANBasic.dll。依据 [PEAK 参数说明](https://www.peak-system.com/produktcd/Develop/PC%20interfaces/Windows/PCAN-Basic%20API/PCAN-Parameter_Documentation.pdf#page=67) 与 [C 接口](https://www.peak-system.com/produktcd/Develop/PC%20interfaces/Windows/PCAN-Basic%20API/Include/PCANBasic.h) 定义调用和时间戳。

- can.list 无需占用。返回 adapters，每项为 deviceId、available、fingerprint。只处理经典 PCAN-USB 的首通道。0、255、全一和重复设备号不提供指纹。缺库返回 PCAN_UNAVAILABLE。
- can.open 要求预留的 id、resource 和 bitrate（125000、250000、500000、1000000）。重枚举核对唯一身份与通道可用性。先设置并读回监听，再初始化，复核设备号和监听。成功返回 state=listening 和 bitrate。监听不确定返回 LISTEN_UNCONFIRMED。release、租约到期与退出释放通道。
- can.read 参数同 uart.read，最多返回 128 行，缓存最近 4096 帧。每行追加 frame，包含 canId、extended、rtr、dlc、deviceUs。timeUs 是采集进程单调时间，deviceUs 来自适配器。远程请求帧没有数据字节。通道故障通过 error 报告，缓存读完后 disconnected 为真。

### 站点与任务读取

本机管理凭据 GET `/api/hardware/adapters` 返回 nodeId、memberId 和 adapters，与 can.list 同形。驱动不可用返回 503 PCAN_UNAVAILABLE。操作、委托和预核清单增加 can.capture，沿用 baud 字段传每秒比特数。资源须为绑定的 pcan。定向读取复用现有 channels、read 和工作台的 /uart 路径。CAN 通道额外返回 kind=can 和每行的 frame，串口保持原有结构。工作台按格式和十六进制 ID 精确过滤，保存与录制仍以完整原始区间为准。CAN 证据 decoder 为 can-v1。

### DBC 信号

can.open 可选 dbc 对象，包含 source 文件名和 text 定义，由设备站从绑定快照生成。支持经典 CAN 非复用整数信号，长度 1 到 53 位，每帧最多 32 个信号。标准和扩展 ID 独立匹配，扩展 ID 按 DBC 高位标志处理。按 Intel 或 Motorola 位序取值，符号扩展后应用比例与偏移。每帧的 frame.dbc 含 source、version、digest 和 signals（name、value、unit），或 reason。长度不符、未知帧、远程请求帧、复用或浮点定义均不生成虚假值。单次读取按 128 帧或约 48 KiB 截止。

## 固件历史与联合时间轴

发起站从 flash、remote-operation 的直接回执投影固件摘要到本地 receipts。工作台通过既有 GET operations 在原任务、宿主与程序实例下读取最近 128 条写入摘要，不返回委托号。同一任务发生串口交接时，摘要中的 `gap.from` 是旧采集操作号，恢复成功后 `gap.resumeId` 为新操作号。早期摘要可能仅有时间，不能推断前后两次采集的关联。若仅受理便离线，需要用原号查询更新终态。固件视图单列写入和启动判定。

读取批次与启动观测增加 clockId，每次硬件进程启动重新生成。时间轴仅在 clockId 一致时按 timeUs 叠加启动版本事件。缺少共同时钟时单列通道。时间轨可缩放和定位。串口提取名称等于数值或名称后接冒号和数值的样本，CAN 读取各 DBC 信号。最多显示每通道 16 组曲线，缺口断线，原记录仍可展开。

## 单次发送

本机所有者凭站点管理凭据调用 POST /api/hardware/send，或由已配对成员使用定向 method=send。请求为 id、delegationId、taskId、project、resource、action、template，模板同 check-send。核对调用者、模板、授权与物理绑定后按操作号扣一次。原号同内容只查询，冲突返回 409，拒绝返回 403。不提供周期下发。

Rust 私有 uart.send 和 can.send 接收独占租约的 id、resource、template。每份租约最多尝试一次。串口复验身份后单次写入，短写不补发。经典 CAN 在已确认监听状态下才尝试切换，单次调用 CAN_Write 并复核恢复。SEND_UNKNOWN 和 RESTORE_UNKNOWN 必须独立核实。回执仅保留模板摘要、状态、driverAccepted、CAN 的 listeningRestored 和 reception=unverified。无论驱动成功与否都不能据此判定物理接收。

### 缺口与诊断

对已有证据的 preview 只在相应行附加已解出的 signals 名称、数值和单位，不带 DBC 文件名、版本或全文。CAN 文本行自身包含原帧十六进制数据，工程师可在预览中逐项核对。若选区缺批，直接观测由 Server 从实际批次范围和数量生成，未知项显式报告缺口。回答不能产生设备操作或验收状态。

### 设备站重启和移动网关

下发途中失去硬件进程且没有可核验的结果时，设备站按原号返回 `unknown`。取消也可能返回 `cancel=unknown`。重启不自动重试，需独立核实现场。设备站每次启动生成新的管理凭据，已失效的站点凭据返回 403。团队配对和设备站管理凭据各自校验。

[移动网关](gateway.md#硬件服务隔离)对硬件路径固定返回 404，通配转发同样受限。
