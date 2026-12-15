# 科研任务的生物工作台组件

## 调用边界

`POST /api/tasks/{taskId}/components/bio`，仅接受 JSON 和本机来源。适用于已存在的科研任务，沿用任务作用域。通过浏览器同源代理或桌面前端使用。UI 状态不依赖 Tauri IPC。旧任务按需生成工作台，任务主文件格式不变。

|action|请求|响应与副作用|
|---|---|---|
|get_workspace|无额外字段|返回 revision、active、items 和可选授权摘要|
|save|当前 revision、active、items|校验目标唯一性、选区和轨道后保存，版本加一。字符串大于等于 8192 字符时在任务目录按内容散列存储。默认传输完整快照，紧凑模式见下文|
|inspect_selection|revision、fields|预览 provider、target、allowed、preview。未选择时拒绝|
|grant、revoke|revision，授权另带 fields|按任务、服务商、对象和数据内容保存授权，撤销清空本任务全部授权|
|ask|revision、question、fields|调用任务模型，无通用工具，返回 reply、target、record 和 revision。不会更新目标或启动科研循环|
|register_track、set_track_visibility、add_marker、undo_operation|revision、target、operationId 和对应操作字段|当前对象的持久变更。相同请求紧接重试返回已有结果|

fields 仅支持 sequence、annotations。空数组只包含对象类型、位置及可用的公开编号。问题本身也会发送至模型。仅对合法的本任务选区进行问答。问答回复中的可选 command 由当前界面再校验，focus_location 和 highlight_location 使用一基闭区间 start、end。临时操作不保存。界面接收不能证明 GPU 已绘制。

工作台变更经任务 SSE 发布 `bio_updated`，data 只包含 revision。更新冲突或坐标无效返回 400，缺少外发权限或来源被拒绝返回 403，任务不存在返回 404，非 JSON 请求返回 415。

## 第三方轨道

`AnnotationTrackProvider(target, length)` 提供 register 和 read(start, end)。register 返回卸载函数。区间采用零基半开，target 必须与活动对象的版本标识一致，name 在同一对象内唯一。JSON 示例采用公开样例，数值为演示数据。

```json
{"name":"教学区间","source":"示例工具 v1","target":"A6BM07.1","rows":[{"start":0,"end":6,"label":"第 1 至 6 位"}]}
```

register_track 使用 track 字段传递该结构。显隐使用 name 和 visible，标记使用 label 并引用当前选区。拒绝缺少来源、重名、越界及非有限数值。

## 工作台快照与分块传输

首次读取返回 `{"revision":0,"active":"","items":[]}`。active 是 items 中唯一的目标标识。Entry 包含 id、target、name、kind、species、sequence、source、tracks、pdb、genes，可选 selection、camera、zoom、genome、structure。完整字段见 [Entry 定义](../../server/src/research/bio/records.ts)。selection 为零基半开整数对，长度必须大于零且不能越界。写操作使用上次确认的 revision。冲突时保留未保存内容并重读，禁止自动覆盖。

| action | 输入 | 成功响应 |
|---|---|---|
| get_workspace | compact 为 true | 工作台清单，长字符串由单字段对象 `{"bioBlob":"摘要"}` 代替 |
| put_chunk | bioBlob、size、offset、data | `{"complete":false}` 或 `{"complete":true}` |
| read_chunk | bioBlob、offset | data、size 和 complete，末块为 true |
| save | compact 为 true、revision、active、items | 展开本任务引用并校验后只返回新 revision |

摘要为原始 UTF-8 字节的 SHA-256 小写十六进制串，共 64 位。size 是总字节数，上传范围 1 至 134217728。offset 是从零开始的字节偏移，必须为 65536 的整数倍。data 使用标准 Base64，每次编码 65536 字节，末块按剩余长度编码。首块可命中完整缓存，收到 complete 后停止上传。否则顺序写入临时文件，最终摘要匹配才发布。中断后从零重新上传，同一任务同一摘要串行写入。分块操作不增加版本，也不触发 SSE。下载合并后校验摘要，缺块或校验失败需重新导入。任务内客户端最多留存 12 个大字段，首次打开仍会重组全部引用。

## 选区、历史与回执

```json
{"action":"ask","revision":7,"question":"说明当前位置的证据限制","fields":[]}
```

先以同版本和 fields 调用 inspect_selection。preview 包含 kind、start、end 和可用的 publicId，可选已授权的区间序列、最多 40 条重叠注释。grant 和 revoke 均递增版本，之后使用新版本提问。问题限 1 至 2000 个字符且不能全为空白。模型调用超时为 60 秒。reply 包含 answer 和可选 command。问答不递增工作台版本。

- `{"action":"history"}` 返回 history 数组，按写入先后保留本任务最近 100 条，旧任务默认空数组。每条与 ask 的 record 同形，含 id、time、provider、question、answer、target、revision、range、digest、source、evidence、expected、receipt 和可选 action。range 为提问时的零基半开位置，digest 为序列摘要。evidence 保存当时的外发预览，可能含已授权内容。撤销授权仅影响后续外发。历史跳转需目标和摘要相符，恢复时不重放命令。
- 无命令记为 none。有命令先记 pending。聚焦或高亮等待 sequence 以及存在的 structure、genome 和有可见轨道时的 tracks。标记、撤销和显隐等待 layers 及保存完成。用户抢占时回报 yielded，组件拒绝或等待超过 10 秒回报 failed。连接中断时未确认的记录保留 pending。
- receipt 携带记录 id、target、revision、status 和无重复的 views。applied 要求当前活动目标一致、收齐 expected，临时操作版本不变，图层操作版本恰好增加一。回执只证明组件报告了执行结果，不保证 GPU 实际绘制。相同终态与相同顺序的视图可重复提交，冲突终态、无效记录和不完整成功回执返回 400。成功返回 `{"ok":true}`，不改变工作台版本。

```json
{"action":"receipt","id":"示例记录","target":"A6BM07.1","revision":7,"status":"applied","views":["sequence","structure","genome","tracks"]}
```

问答与回执不广播正文。接到本任务较新的 bio_updated 或事件流重连后重新核对清单，跳过旧版本与其他任务的事件。模型不可用、缓存失效及参数错误返回 400 和 error 字段。
