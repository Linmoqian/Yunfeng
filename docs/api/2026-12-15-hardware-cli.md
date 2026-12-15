# 无窗口硬件站 CLI

## 接口元信息

云枫嵌入式工作台维护，0.1.0 开发版。设备端本机所有者通过 `yunfeng hardware` 调用。依赖 Node 24、已构建的本地 Server、团队节点和[原生硬件进程](2026-12-15-hardware-service.md)。[构建步骤](../../tests/README.md)提供仓库内运行方式。

## 调用与权限

在 Windows x64 使用当前用户独占且限制访问的专用目录，避免共享目录。安装为当前用户登记已有组件，无需管理员或桌面。仅从可信安装源指定程序。CLI 不安装驱动，不修改系统服务。安装摘要用于发现登记后单个入口文件的变动，不验证软件来源、依赖目录或数字签名。

除 help 外必须传 `--home` 绝对目录。标准输出为每行一个 JSON 对象，错误写入标准错误流，失败退出码为 1。以下动作均为本机管理入口。

| 动作 | 参数 | 结果与副作用 |
| --- | --- | --- |
| install | --server 指向编译后的 index.js，--node-bin 和 --hardware-bin 分别指定两个可执行文件，均为绝对路径 | installed 为 true。独占新建 installation.json，登记绝对路径和 SHA-256 |
| doctor | 无 | 返回 installed 和组件检查结果。verified、changed、unreadable 分别表示摘要相符、变更、不可读。仅对通过检查的硬件进程执行握手。工具未配置时显示 unconfigured |
| start | 无 | 前台运行，依次启动团队节点、Server 和硬件进程，全部就绪时输出 running 为 true。保持当前终端或由进程管理器托管 |
| status | 无 | 返回 running 和就绪时的 node.id、server.version、hardware 版本、协议与能力。仅在本机控制入口确认进程后显示运行中 |
| stop | 无 | 通过本地节点控制凭据请求关闭。stopping 表示已受理，待 start 退出后核对 status |
| uninstall | 无 | 停止后仅移除安装登记，保留团队、数据、审计和原软件，返回 installed 为 false |

### 配对和程序登记

以下命令均要求站点正在运行。先与已有团队配对并等待团队同步，再登记本机程序，避免新建独立团队。配对只建立节点信任。

| 动作 | 参数 | 结果与副作用 |
| --- | --- | --- |
| network | 无 | 返回本站测试地址 address、可连接端点 endpoints 与受信电脑 trusted，不显示配对码 |
| pair | --address 为对端节点 HTTPS 地址 | 发起配对，返回待核对的 pairings，包含会话 id、peerId、短时 code 与到期时间 expires |
| pairings | 无 | 在接收端查看待确认会话。只在私有终端查看，禁止记录或转发配对码 |
| confirm | --session 为配对会话编号，另从标准输入读取一行配对码 | 两端现场核对同一会话后分别确认。以两端 network 返回受信电脑为准 |
| unpair | --peer 为电脑编号 | 撤销本端对该电脑的信任 |
| register | --owner-name 和 --name 分别为所有者和程序名称，各 1–32 字符 | 无团队时创建本地团队。有本机所有者时核对原成员，首次配置可创建 Human，登记直属 Program。返回 nodeId、ownerId、memberId，重启沿用原编号 |
| disable、enable | 无 | 停用或启用已登记成员。停用清空能力，重新启用重新握手发布 |
| delegations | 无 | 经本机设备站管理入口查询当前实例最近 100 条委托摘要。初始为空，配对、登记、绑定均不增加委托 |
| submit | --id、--task、--resource、--ttl-ms | 只提交本机通道预留，最多 300000 毫秒。要求已启用程序和登记的别名。无设备收发权限 |
| operation | --id | 按号查回执，失败、被取消、中断和未知状态分别显示 |
| cancel | --id | 请求释放通道并返回独立取消结果。完整字段见[操作接口](2026-12-15-hardware-service.md) |
| bind | --resource 为别名，--kind 为 board、uart、probe 或 pcan。标准输入为一行 JSON | 登记本机待核验条件，不连接设备。返回 id、kind、verified。别名不能覆盖 |

状态中的 program 由节点目录和本机登记共同确定。前台进程每 20 秒核对并续报程序能力，发给团队的能力来自原生握手。登记的资源只在本机显示，verified 为 false 时不对团队声明可用。ownerVerified 仅在节点确认该所有者时为 true。旧节点缺少所有者接口时仍可登记直属成员，ownerVerified 保持 false，不能据此签发委托。

绑定示例中，别名以小写字母开头，后续仅允许小写字母、数字、短横线和下划线，总长最多 64。标准输入只接受 identity 和 location 两个字段，分别是稳定设备标识与物理位置，各 1–256 字符。只保存二者组合的 SHA-256。单独的 COM 号不可作为核验条件。实际使用时从私有输入提供标识，避免把设备信息写入命令历史。

```json
{"identity":"usb-fixture-a","location":"slot-a"}
```

## 示例

在仓库根目录执行。启动后从另一终端使用相同的 home 查询并停止。此例不发起设备操作。

```powershell
$station = Join-Path $env:LOCALAPPDATA 'Yunfeng\Station'
$cli = 'app/cli/packages/cli/dist/index.js'
node $cli hardware install --home $station --server (Resolve-Path 'server/dist/index.js') --node-bin (Resolve-Path 'team-service/target/debug/yunfeng-team-node.exe') --hardware-bin (Resolve-Path 'hardware-service/target/debug/yunfeng-hardware.exe')
node $cli hardware doctor --home $station
node $cli hardware start --home $station
```

```powershell
$station = Join-Path $env:LOCALAPPDATA 'Yunfeng\Station'
$cli = 'app/cli/packages/cli/dist/index.js'
node $cli hardware status --home $station
node $cli hardware stop --home $station
```

## 错误与恢复

- ALREADY_INSTALLED、STOP_REQUIRED 或 ALREADY_RUNNING 表示登记或运行状态冲突。核对状态，停止并卸载旧登记后再更新。
- COMPONENT_CHANGED 或 INVALID_INSTALLATION 表示入口校验失败。核对安装来源，不能通过覆盖摘要绕过检查。
- INVALID_HANDSHAKE、START_TIMEOUT、CHILD_EXIT 或 STATION_UNAVAILABLE 表示组件未就绪。先自检，核对程序和运行目录。
- NODE_ 或 SERVER_ 开头的传输错误表示对应本机服务不可达。管理操作不会自动重发。
- NETWORK_UNAVAILABLE、INVALID_ADDRESS 或 INVALID_CODE 表示节点缺少可信网络、端点或配对码错误。需要带有可信电脑扩展的节点。
- NODE_CHANGED、MEMBER_CHANGED、OWNER_CHANGED 或 NOT_REGISTERED 表示身份变化或尚未登记。保留原记录，核对宿主和成员。
- INVALID_BINDING、BINDING_EXISTS 或 BINDING_LIMIT 表示别名、核验条件不正确、重复登记或超过 128 个资源。
- INVALID_ARGUMENT、ABSOLUTE_HOME_REQUIRED、ABSOLUTE_PATH_REQUIRED 或 UNKNOWN_ACTION 表示参数有误。其他未分类故障使用 STATION_FAILED，错误不回显凭据。

## 兼容与变更

2026-12-15 增加设备站生命周期、配对、程序登记和资源绑定命令。旧 CLI 交互入口继续使用。运行记录与控制凭据保存在本机，不能同步到团队或提交到仓库。当前未提供真实设备写入入口。

## Windows 本机串口登记

设备站启动、登记且启用程序后，`yunfeng hardware ports --home <绝对目录>` 返回 ports 数组。每项只有 port 和 bindable，枚举不连接设备。空列表表示当前没有可列出的串口。命令不向团队发布设备身份。

`yunfeng hardware bind --home <绝对目录> --resource console --kind uart --port COM9` 以本次枚举选择端口，示例中的 COM9 应替换为本机已核对的端口。保存稳定身份和位置摘要，不保存 COM 号作为连接依据。不存在、身份不可靠或匹配歧义时返回 PORT_UNVERIFIED。其他资源仍通过标准输入提交描述。登记成功不表示已连接、已获授权或已验证板卡。

## 本机串口采集

以下命令均须追加 `--home <绝对目录>`。仅在已核对设备、项目与任务后主动发起采集。打开串口可能改变控制线状态。采集不会向串口下发数据。

| 命令 | 含义 |
| --- | --- |
| `capture --id read-1 --task task-a --resource console --ttl-ms 60000 --baud 115200` | 以已启用程序启动最多 60 秒的 8N1 采集，返回操作回执。相同操作号绑定任务、资源、时长和波特率 |
| `read --id read-1 --task task-a --after 0` | 从首批开始读取当前可用快照。继续时使用返回的 cursor。采集结束后无法追读 |
| `cancel --id read-1` | 停止采集并释放通道，查询操作可核对结果 |

同一台电脑的任务 Server 可指定 `--read-station` 读取对应程序和任务的活动通道。参见[本机串口采集与桌面读取](2026-12-15-hardware-service.md#本机串口采集与桌面读取)。

## 所有者委托

以下为 `yunfeng hardware` 的子命令，均追加 `--home <所有者独占的站点绝对目录>`。要求团队节点支持所有者核验。缺少所有者信息时仍能查看状态，不能签发新委托。例中使用演示串口资源，实际采集需先核对目标设备。

| 命令 | 作用 |
| --- | --- |
| `delegate --caller-node <宿主ID> --caller-member <成员ID> --project monitor --task dev --resource console --action uart.capture --baud 115200 --ttl-ms 120000 --max-ms 30000 --count 2` | 指定成员在该项目任务内，未来两分钟最多启动两次采集，每次不超过 30 秒。保存返回的 delegation.id |
| `delegations` | 查看本程序最近 100 条授权、剩余次数与撤销时间 |
| `invoke --id read-1 --delegation <委托ID> --project monitor --task dev --resource console --action uart.capture --baud 115200 --ttl-ms 12000` | 从所有者本机执行匹配委托，调用者固定为已登记的本机所有者。操作状态沿用 operation、read、cancel 查询 |
| `revoke --id <委托ID>` | 撤销后拒绝新操作。程序停用后仍可由本机所有者撤销，重复撤销保留首次时间 |

预留使用 `--action resource.reserve` 并省略波特率。无委托的 submit 和 capture 是本机管理者主动操作，只有 invoke 走委托入口。不要向 Agent 或远端提供站点目录、站点凭据或管理端命令执行权。手机号、账号和配对码都不能替代成员 ID。

## 单次发送模板预检

沿用 delegate 命令，action 指定 `uart.send` 或 `can.send`，省略 --baud。标准输入传一行 JSON，最多 2048 个字符。串口示例为 `{"baud":115200,"hex":"4142430a"}`，经典 CAN 示例为 `{"bitrate":500000,"extended":false,"canId":291,"hex":"0102"}`。仅在授权明确允许该内容时签发。模板内容不会出现在命令参数和授权列表中。

使用 `check-send --delegation <委托ID> --project monitor --task dev --resource console --action uart.send` 和同一份标准输入检查本机所有者的委托。成功返回 matched 为 true、executed 为 false 和 remaining。只预检授权，不占用设备、不下发、不扣次。实际单次写入在 HW-31 验证。

## 两台已配对电脑的定向操作

先在设备站 B 注册程序、核对物理资源，再与尚未加入其他团队的 A 完成双方配对。两端运行 `yunfeng hardware callers --home <站点目录>`，teamReady 表示已有团队，syncIssue 表示节点报告同步问题，callers 仅列本机和直接信任节点上已启用的人或 Agent。待 A 可看到 B 的所有者，再在 A 注册并等 B 看到 A 的所有者。已有同一团队的节点沿用原登记。不同团队不会自动合并。

B 所有者用 delegate 指定 A 的 nodeId 与 ownerId。A 以本机已登记所有者身份运行以下命令。均加 `yunfeng hardware` 前缀、`--home <A站点目录>` 和 `--peer <B节点ID> --program <B程序ID> --delegation <委托ID> --task dev --id remote-1`。

| 子命令 | 用途 |
| --- | --- |
| `remote --project monitor --resource console --action uart.capture --baud 115200 --ttl-ms 12000` | 定向发起一次采集，设备站核对委托、资源与次数 |
| `remote-operation` | 按原编号核对设备站账本，不会触发新的采集 |
| `remote-cancel` | 请求取消，返回独立的 cancel 字段。再用 remote-operation 核实原操作状态 |

REMOTE_UNAVAILABLE 表示无法建立或保持定向通信，REMOTE_RESULT_UNKNOWN 表示未取得可核实的回执。两种情况均不能据此推断设备没有动作。应先按原号查询，禁止用新号自动重试。解除配对后重新配对仍需重签。旧节点缺少定向接口时拒绝委派。

## 定向传输文件

设备站沿用 delegate 的身份、任务、资源和时限，指定 `--action artifact.receive --count 1 --bytes <长度> --digest <小写SHA256>`。发起站使用上节的五个目标参数和 `--project monitor --resource console`，选择 `transfer --file <绝对路径>` 顺序发送，或加 `--part <从0开始的编号>` 只发一块。文件限 1 字节至 16 MiB。使用 `transfer-status` 查询原号的 missing，超时后先查再补。每次补块重新核验整件摘要。传输成功仅证明设备站收齐并验证文件。

## 远端撤权

发起站运行 `yunfeng hardware remote-revoke --home <发起站目录> --peer <节点ID> --program <程序ID> --task dev --delegation <委托ID>`。本机先把撤权意图写入 revocations.sqlite，立即阻止该授权用于新的委派或分块。返回 pending 表示待送达，设备站尚可能按原授权执行。发起站运行期间依次重试，重启保留请求。同一命令再次运行可核对 revoked 和设备站的 revokedAt。旧信任代次失效时不能确认，设备站所有者仍可在当地运行 revoke。

## 设备端批准固定清单

在 delegate 中指定 `--action sequence`，次数等于步骤数（1 至 8），max-ms 为整份清单的运行预算，需要留出检查和调度时间。使用单行标准输入登记，示例为同一台架先预留再被动采集。

```json
{"id":"planned","steps":[{"id":"planned-1","action":"resource.reserve","ttlMs":4000},{"id":"planned-2","action":"uart.capture","baud":115200,"ttlMs":1000}]}
```

取得 sequenceDigest 后，发起站用上文定向委派的目标参数加 `remote-sequence --digest <sequenceDigest>`，id 为 planned。逐步查询使用各步编号和原委托。需要停止后续步骤时可取消清单或撤销授权。已批准的设备站本地清单可以在发起机离线时继续，设备站重启不会自动重放。

## 给 Agent 指定任务清单

1. 在发起站运行 `yunfeng hardware agent --home <目录> --name <名称>` 登记一个独立的团队 Agent。也可使用已在该节点启用的 Agent。用 callers 在设备站核对同步结果。
2. 设备站所有者以该 Agent 成员编号签发前述 sequence 委托。发起站所有者运行 `yunfeng hardware assign --home <目录> --agent <本机Agent编号> --task <任务号> --peer <设备站节点> --program <设备程序成员> --delegation <委托号> --id <清单号> --digest <清单摘要>`。这只登记任务分配，重复指定同一任务会更换其当前清单，原委托仍应按需在设备站撤销。
3. 任务关联对应程序，并用 `--agent-station <发起站目录>` 显式启用任务 Server 的硬件工具。只读取串口的 --read-station 不会启用该工具。任务、代理、节点、清单和授权均由宿主校验。开发任务调用 app_hardware，科研任务在 execute 中操作。打开工作台时间轴刷新操作记录。

## 登记配方与独立构建

在发起站本地运行 `yunfeng hardware recipe --home <站点目录> --project <项目别名>`，用单行 JSON 输入工程师预先审核的固定命令。仅在本机保存目录、参数和程序路径。项目别名只接受小写字母、数字、下划线和短横线，最长 64 字符，不覆盖已登记配方。构建程序必须支持 --version，构建命令及工程脚本按当前用户权限运行，务必只登记可信项目。

```json
{"cwd":"D:/example/fw","program":"D:/tools/cmake.exe","args":["--build","build"],"board":"STM32F407","marker":"FW {build}","files":[{"name":"boot.bin","address":134217728}]}
```

运行 `yunfeng hardware build --home <站点目录> --project <项目别名> --task dev --id build-001`。cwd 必须为 Git 根目录。项目命令需把本轮镜像写到环境变量 YUNFENG_BUILD_DIR 指定的全新目录，并使用 YUNFENG_BUILD_ID 区分版本。固定参数中也可使用 {out} 和 {build}。构建最长 300 秒。版本标识 marker 必须含 {build}。STM32F407 接收 1 个二进制文件，ESP32-S3 接收 3 至 8 个，按字节给出地址，不允许重叠。设备端还需核对具体板型容量及布局。

成功返回 built、项目与任务、构建号、板型、预期标识、Git 版本、工作区摘要、配方摘要、工具版本及摘要、文件名、地址、长度与 SHA-256。工作区摘要覆盖已跟踪差异与非忽略的未跟踪文件，不覆盖忽略项和外部依赖。失败记录保留在本机，BUILD_EXISTS 禁止复用构建号，BUILD_FAILED、MISSING_ARTIFACT、IMAGE_RANGE、SOURCE_CHANGED 均不得进入传输。

## 发送本轮固件

设备站为已绑定的 board 资源签发 `delegate --action firmware.receive --board STM32F407 --recipe <登记返回的recipeDigest>`，沿用调用成员、任务、工程、时长和次数限制。板型也可为 ESP32-S3。发起站运行 `publish --peer <节点> --program <程序> --delegation <委托> --project <工程> --task <任务> --resource <板别名> --id <构建号>`，可选 --part。只读取对应构建的固件文件，不接受 --file。每次发送前重新检查当前文件和构建清单。ARTIFACT_CHANGED 表示不可使用该构建。原号用 transfer-status 查询缺块及终态。

## 板卡登记与独立写入

设备端所有者先绑定 board、uart，STM32 还要绑定 probe。运行 `hardware profile --home <目录> --resource target`，通过标准输入传一行 JSON。示例仅示意字段，工具路径、设备标识、容量和地址需由本机核实。配置按程序和板卡只写一次，换板或工具升级需新建别名并重新委托。

```json
{"board":"STM32F407","capacity":1048576,"uid":"000000000000000000000000","serial":"00000000","interface":"swd","uart":"console","baud":115200,"addresses":[134217728],"tool":"D:/tools/openocd.exe"}
```

ESP32-S3 的 uid 为冒号分隔的六字节 MAC，不传 serial，interface 与 uart 同为已核验串口的别名。capacity 使用实际字节容量，addresses 必须逐一对应工程镜像，按升序给出 3 至 8 个 4 KiB 对齐的地址并从零开始。

设备端另发 `delegate --action firmware.flash --board <板型> --recipe <配方摘要>`，调用者、任务、项目和板卡与收件一致。发起端使用 `flash --peer <节点> --program <程序> --delegation <写入委托> --project <工程> --task <任务> --resource target --build <已收构建号> --id <新写入操作号>`。按该操作号使用 remote-operation 查询，dispatching 只能说明设备端已受理。unknown 必须核对设备，禁止用新号自动重试。

写入委托还允许按登记参数在复位后观察至多 5 秒新日志。查询须分别查看 verified、boot.state 和 gap。启动判定不沿用旧采集数据，缺少版本行时为 unverified。若设备只在复位瞬间输出一次，可能需要在测试固件上延后版本行。

## 单轮自动迭代

使用与 flash 相同的参数，把命令名改成 iterate，并增加 `--receive <收件委托号>`。每次指定全新的 --build 和 --id。自动调用本机已登记配方，复验并发布该轮构建，再用独立委托发起一次写入，最多查询 300 秒。只有返回的构建号和摘要相同、写入校验成功且本轮启动通过，才返回 accepted=true 和零退出码。重复构建号报 BUILD_EXISTS。传输失败、撤权或额度不足会停止后续动作。通信超时须用原写入号查询，不自动补发。

## 经典 CAN 采集

在设备站使用 `adapters` 查询本机设备号、可用性与可绑定状态。对已设置唯一设备号的 PCAN-USB 执行 `bind --kind pcan --resource bus --device-id 42`。设备号按本机返回值替换。旧版手工描述不能代替实际设备号。在设备端运行 `can-capture --id frames --task dev --resource bus --ttl-ms 60000 --bitrate 500000`，沿用 read、operation、cancel。委托、本机 invoke 和 remote 使用 `--action can.capture --bitrate 500000`，支持 125、250、500 和 1000 kbit/s。默认只监听，不发送。

绑定设备号时可额外指定 `--dbc <本机绝对路径.dbc>`，仅在设备端保存 UTF-8 定义快照。选择的文件名、版本、摘要和信号名、值、单位将随已授权数据传输，请使用可共享的文件名。原文件与本机路径不传到对端。当前上限 32 KiB，转为 JSON 后不超过 60000 字节。换定义使用新的资源别名。

发起端把已核对的写入回执摘要保存在本机站点的 receipts 下。交接串口时保留原采集号 `gap.from` 与恢复成功后的 `gap.resumeId`，用于对照原任务的故障引用。任务 Server 指向该 --read-station 后，可在同一程序的固件和时间轴页签核对。RECEIPT_NOT_SAVED 表示本地保存失败，设备端可能已有结果，需用原号查询。

## 单次发送

使用 check-send 所示参数与标准输入，把命令名改成 `send` 并增加 `--id <新操作号>`。本地通过设备站所有者核验。远端同时指定 --peer 和 --program，要求调用者拥有对应的委托。必须使用空闲通道。模板之外的字段、周期和多帧均拒绝。受理后消耗一次额度，即使通道忙也不会自动重试。用 operation 或 remote-operation 核对原号。driverAccepted 只代表驱动受理。CAN 的 listeningRestored 表示驱动报告已恢复被动监听。两类 reception 均为 unverified，实际收帧应在独立接收端验证。
