# 本机硬件进程托管

`host.ts` 从可信启动参数读取已安装的程序绝对路径，负责按需启动、握手、故障处理和关闭。`admin.ts` 区分状态入口与设备站管理权限。`ledger.ts` 管理本机 SQLite 记录。HTTP 调用方不能指定程序、环境或命令行。见[接口约定](../../../docs/api/2026-12-15-hardware-service.md)。

`operations.ts` 校验本机预留、查询和取消请求，调用原生进程并保留回执。操作号在同一宿主和程序实例内不能被用于其他内容。遇到无法确认的原生结果时保留未知状态。

`workspaces.ts` 保存任务内的程序引用，独立于设备站委托与操作记录。查询只返回引用，不传递程序凭据或工程目录。

`station-reader.ts` 只读显式指定的本机站点。串口采集须由设备端先发起，使用授权任务的操作号分批读取。

evidence.ts 从原始通道复取选定批次。recordings.ts 管理用户主动开启的有界录制与停止。任务证据只在本任务目录保存，回放不访问设备。见[接口约定](../../../docs/api/2026-12-15-hardware-service.md)。

diagnosis.ts 使用 Pi ModelRuntime 的独立无工具请求，只发送本次预览授权的用户消息。运行 `node --test tests/hardware-diagnosis.test.mjs` 通过回环模型替身验证发出的内容与拒绝行为。

delegations.ts 从可信站点上下文核对所有权、成员资格和设备绑定。ledger.ts 事务保存委托余量与操作记录，operations.ts 共用原生下发路径。

peer.ts 在接收端复核定向委派，按本机实例和配对代次隔离操作。它只接受站点管理入口的受信转交。
