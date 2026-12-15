# 科研任务的生物工作台组件

## 调用边界

`POST /api/tasks/{taskId}/components/bio`，仅接受 JSON 和本机来源。适用于已存在的科研任务，沿用任务作用域。通过浏览器同源代理或桌面前端使用。UI 状态不依赖 Tauri IPC。旧任务按需生成工作台，任务主文件格式不变。

|action|请求|响应与副作用|
|---|---|---|
|get_workspace|无额外字段|返回 revision、active、items 和可选授权摘要|
|save|当前 revision、active、items|校验目标唯一性、选区和轨道后保存，版本加一。字符串大于等于 8192 字符时在任务目录按内容散列存储。线路仍为完整快照|
|inspect_selection|revision、fields|预览 provider、target、allowed、preview。未选择时拒绝|
|grant、revoke|revision，授权另带 fields|按任务、服务商、对象和数据内容保存授权，撤销清空本任务全部授权|
|ask|revision、question、fields|调用任务模型，无通用工具，返回 reply、target 和 revision。不会更新目标或启动科研循环|
|register_track、set_track_visibility、add_marker、undo_operation|revision、target、operationId 和对应操作字段|当前对象的持久变更。相同请求紧接重试返回已有结果|

fields 仅支持 sequence、annotations。空数组只包含对象类型、位置及可用的公开编号。问题本身也会发送至模型。仅对合法的本任务选区进行问答。问答回复中的可选 command 由当前界面再校验，focus_location 和 highlight_location 使用一基闭区间 start、end。临时操作不保存。界面接收不能证明 GPU 已绘制。

工作台变更经任务 SSE 发布 `bio_updated`，data 只包含 revision。更新冲突或坐标无效返回 400，缺少外发权限或来源被拒绝返回 403，任务不存在返回 404，非 JSON 请求返回 415。

## 第三方轨道

`AnnotationTrackProvider(target, length)` 提供 register 和 read(start, end)。register 返回卸载函数。区间采用零基半开，target 必须与活动对象的版本标识一致，name 在同一对象内唯一。JSON 示例采用公开样例，数值为演示数据。

```json
{"name":"教学区间","source":"示例工具 v1","target":"A6BM07.1","rows":[{"start":0,"end":6,"label":"第 1 至 6 位"}]}
```

register_track 使用 track 字段传递该结构。显隐使用 name 和 visible，标记使用 label 并引用当前选区。拒绝缺少来源、重名、越界及非有限数值。
