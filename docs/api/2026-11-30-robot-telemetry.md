# 机器人遥测适配器

| 项目 | 内容 |
| --- | --- |
| 接口标识 | `createArmTelemetryAdapter`、`createVehicleTelemetryAdapter`、`createHttpRobotTelemetrySource` |
| 调用方 | 团队成员 SDK 的 `RoboticArm`、`VehicleRobot` 和受信宿主 |
| 稳定性 | SDK 实验性接口，0.1.0 |
| 设备链路 | 网线或 Wi-Fi 访问工程师配置的设备网关，网卡及路由由宿主系统管理 |
| 授权 | 通过成员调用时，建立连接和读取遥测均复用 `robotAuthorize("telemetry")`。网关凭据由宿主单独保管 |

## 请求

| 字段 | 类型 | 必填 | 约束与含义 |
| --- | --- | --- | --- |
| `deviceId` | string | 是 | 与实际网关快照的设备标识完全一致，1–128 字符，无空白或控制字符 |
| `source` | RobotTelemetrySource | 是 | 包含 `medium` 与 `read(signal)`，返回已映射的最新设备帧。宿主可复用既有网关客户端 |
| `medium` | ethernet 或 wifi | HTTP 源必填 | 网线或 Wi-Fi 的配置记录 |
| `endpoint` | string | HTTP 源必填 | 已有 JSON 遥测资源的完整 URL，不含用户名、密码或片段 |
| `timeoutMs` | integer | 否 | 默认 1500，范围 100–5000 毫秒，覆盖连接和读取响应体 |
| `allowInsecureHttp` | boolean | 否 | 默认 false。非回环 HTTP 仅在宿主确认受信网段时显式启用 |
| `bearerToken` | string | 否 | HTTPS 网关的独立 Bearer 凭据，1–4096 个可打印非空白 ASCII 字符 |
| `decode` | function | 否 | 同步将既有网关的 JSON 映射为下表的设备帧。省略时直接校验响应体 |

HTTP 源执行一次 GET 并要求 HTTP 200 和 JSON 内容类型。响应限 64 KiB，读取时拒绝重定向。网关使用其他协议时，由宿主把现有客户端的读取方法传给 `RobotTelemetrySource`，并响应取消信号。SDK 无新增服务端路由。

## 设备帧与返回

| 输入字段 | 必填 | 约束与含义 |
| --- | --- | --- |
| `kind` | 是 | `arm` 或 `vehicle`，须与创建的适配器一致 |
| `deviceId` | 是 | 网关的设备标识 |
| `sampledAt` | 是 | 设备采样的 UTC ISO 时间，写作 `YYYY-MM-DDTHH:mm:ss[.fraction]Z`，小数 1–9 位 |
| `emergencyStopped` | 是 | 网关真实回报的布尔急停状态 |
| `valid` | 否 | 网关显式报告的有效性。false 或非布尔值拒绝 |
| `mode` | 否 | hardware / simulation / unknown，省略时输出 unknown |
| `batteryPercent` | 否 | 0–100 的有限数值 |
| `joints[]` | 机械臂必填 | 1–32 个关节，名称唯一。旋转关节包含 `name`、`kind: "revolute"`、`positionRadians`。直线关节包含 `name`、`kind: "prismatic"`、`positionMeters` |
| `coordinates` | 车辆必填 | `frameId` 为稳定的参考系标识，`xMeters`、`yMeters` 必填，`zMeters` 可选，均为有限米制数值 |

一次成功读取返回 `connected: true`、`deviceId`、`kind`、`medium`、`mode`、`emergencyStopped`、可选 `batteryPercent` 和该设备专属字段。输出 `timestamp` 保留 `sampledAt`，`receivedAt` 是 SDK 完成读取的 UTC 时间。网关集成须提供真实采样时间、有效性及急停状态。车辆坐标保留来源参考系，宿主按其定义解释原点和轴方向。

## 生命周期与错误

- `connect()` 以第一帧通过校验为成功，重复连接复用当前会话。
- `readTelemetry()` 重新核对成员权限并请求当前读数。同一会话内重叠读取共用一个在途请求。样本最多落后 2 秒、超前 1 秒，早于会话中最后一个已接收样本的帧拒绝。
- `disconnect()` 取消在途读取并清除会话，允许在权限撤销后回收。重连重新校验首帧。失败后调用方得到错误，自行决定何时重新读取或重连。
- 适配器只读。`execute()` 和 `emergencyStop()` 返回 `ROBOT_READ_ONLY`。原有控制型适配器沿用既有授权和回执路径。

| 错误 | 含义 |
| --- | --- |
| `ROBOT_INVALID_DEVICE_ID`、`ROBOT_INVALID_LINK` | 设备配置无效 |
| `ROBOT_DISCONNECTED`、`ROBOT_READ_ONLY` | 会话已断开或尝试调用只读适配器的控制功能 |
| `ROBOT_DEVICE_MISMATCH`、`ROBOT_KIND_MISMATCH` | 设备身份或类型不符 |
| `ROBOT_INVALID_TELEMETRY`、`ROBOT_STALE_TELEMETRY`、`ROBOT_OUT_OF_ORDER_TELEMETRY` | 字段缺失或非法、采样时间过期、帧顺序逆转 |
| `ROBOT_GATEWAY_TIMEOUT`、`ROBOT_GATEWAY_CANCELLED`、`ROBOT_GATEWAY_UNREACHABLE` | 网关超时、请求取消或网络失败 |
| `ROBOT_GATEWAY_ACCESS_DENIED`、`ROBOT_GATEWAY_HTTP_ERROR`、`ROBOT_GATEWAY_REDIRECT` | 网关拒绝访问、返回异常或重定向 |
| `ROBOT_GATEWAY_INVALID_RESPONSE`、`ROBOT_GATEWAY_RESPONSE_TOO_LARGE`、`ROBOT_GATEWAY_DECODE_FAILED` | 网关响应无法解析、超过限制或映射失败 |
| `ROBOT_GATEWAY_INVALID_ENDPOINT`、`ROBOT_GATEWAY_INVALID_MEDIUM`、`ROBOT_GATEWAY_INVALID_TIMEOUT`、`ROBOT_GATEWAY_INVALID_TOKEN` | HTTP 源配置无效 |

SDK 继续由现有成员入口校验身份和启用状态。网关配置来自信任的宿主，团队令牌和网关令牌分别使用。适配器不自动发现设备、记录凭据或启动循环轮询。

可运行示例见[团队成员 SDK](../../team-service/sdk/README.md#通过设备网关读取遥测)，链路图见[机器人遥测适配器](../design/robot-telemetry-adapters.md)。
