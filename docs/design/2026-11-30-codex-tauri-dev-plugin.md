# Codex Tauri 开发与调试插件设计稿

本文为评审提案。插件安装在 Codex 用户级全局范围，一次安装即可服务多个 Tauri 工作树。目标是在 Codex 内完成一次桌面开发闭环：启动或连接开发版，定位日志，查看并操作真实窗口，修改后核对热重载，复测性能，再保留可复查的结果。首个适配项目为 Windows 上的 Yunfeng，后续按平台补齐能力。

![Codex 调试 Tauri 的开发闭环](../architecture/codex-tauri-dev-loop.png)

## 首版开发闭环

| 工程师当前要做的事 | 插件流程与反馈 |
| --- | --- |
| 跑起应用 | 检测项目入口、目标目录、已有进程与端口。启动使用仓库定义的 `pnpm tauri dev`；仅在授权启动时建立带日志的开发会话。已有会话优先绑定。区分 Vite 就绪、Rust 编译、应用窗口出现和项目就绪检查 |
| 找出异常 | 按本次会话读取编译与启动终端、Rust、Node 服务和 WebView Console，使用来源、时间、窗口与代次筛选。项目没有启用的来源显示未接入 |
| 看见并复现 | 优先在 Codex 内置浏览器打开当前开发会话的 React 页面，检查 DOM、控制台和实际服务结果。IPC 验证使用对应的应用 WebView，窗口、托盘和系统对话框使用原生工具。点击后回读同一页面或窗口状态，并保留相应截图 |
| 修改并复查 | 使用 Codex 已有代码编辑流程。前端 HMR 确认目标页面和实际变更。Rust 重建期间标记会话重连，旧窗口句柄失效，绑定新进程后再执行项目就绪检查 |
| 做性能前后对比 | 在相同项目、构建模式、窗口和测试步骤下运行预定义场景。输出原始样本与统计，单列失败和环境差异 |
| 交接或结束 | 导出日志片段、截图、回执及指标摘要。保留开发会话便于继续工作，或在得到明确停止指令后退出插件启动并仍可归属的进程树 |

Yunfeng 的 Tauri 应用由 React 前端和 Rust 桌面壳组成。Tauri CLI 管理 Vite 和 Cargo，Windows 使用 WebView2 渲染 React。Rust 壳提供窗口、托盘、本机能力和 IPC。首版以现有 WebView、原生窗口与组件接口为试验对象，正式健康检查、可复现测试数据和场景标识由项目适配声明。[桌面开发入口](../../yunfeng/desktop/scripts/dev/README.md) · [热重载](../development/hot-reload.md) · [组件共享](../api/2026-10-14-component-sharing.md)

2026-11-30 在现有 Yunfeng 开发工作区启动验证。Vite 报告 898 ms 就绪，Cargo 报告开发编译耗时 3 分 09 秒，前端根路径与经 Vite 转发的 `/api/health` 均返回 HTTP 200。原生截图确认工作台显示。窗口控件树当次未能读取，终端可见重复的 React 子元素 key 警告。两条观测记录分别说明截图和控件树需要独立探测、重复告警需要按来源和内容汇总。这组耗时为单次开发启动观测，性能回归仍需重复采样。

## 插件架构

![Codex Tauri 开发调试插件分层和证据流](../architecture/codex-tauri-dev-plugin.png)

- **全局 Codex 技能和本机 MCP。** 通过用户级 marketplace 安装一个插件包，其中包含技能、MCP 配置和本机运行入口。技能组合项目已有开发命令、MCP 诊断与 Codex 原生窗口工具。MCP 用本机 stdio 提供会话发现、终端与控制台采集、进程采样和证据索引。原生窗口动作由 Codex 会话把同一代次的窗口交给宿主 UI 工具。
- **项目适配。** 全局插件按工作树自动识别标准 Tauri 入口。用 `src-tauri` 配置定位应用与 `devUrl`，再结合 `package.json` 脚本和包管理器确定候选启动命令。项目可覆盖入口或补充健康探针和验收场景。有多个候选或无法确定时先显示候选与依据。选择检测只读文件，启动仍按本次授权。不同工作树各自绑定会话，日志、端口和证据目录归属对应会话。已有会话读取现有日志与系统状态，由插件启动的会话另外采集标准输出和错误输出。Yunfeng 的组件能力继续走现有组件权限。
- **Windows 观测。** 原生控件、标题栏、托盘、系统对话框、焦点和窗口截图使用 Codex 已有原生控制。需要 Console、WebView 异常或网络观测时，单独启用仅本机可访问、随开发进程生灭的 WebView2 调试连接。连接的浏览器进程、端口和页面目标必须归属本次会话，编译后新窗口需重新核对。DevTools 和 WebDriver 证据标注为 WebView，原生窗口证据单独保存。 [Tauri 调试](https://v2.tauri.app/develop/debug/#webview-console) · [Microsoft WebView2 调试](https://learn.microsoft.com/en-us/microsoft-edge/webview2/how-to/debug-visual-studio-code#using-an-environment-variable) · [WebDriver 屏幕捕获](https://www.w3.org/TR/webdriver/#screen-capture)
- **日志与诊断探针。** 默认捕获开发命令已有输出，有界缓冲并标记截断与丢失。Rust 结构化日志如有需要可选用项目既有 logger 或官方 Tauri 日志插件。WebView Console 与异常由受限 DevTools 适配采集，连接失败与 HTTP 错误响应分别标记。外置 Node 服务与 WebView 日志各自记录来源。自定义 IPC 计时、就绪事件或统一日志事件作为可选的开发功能，按精确窗口权限注册。 [Tauri Logging](https://v2.tauri.app/plugin/logging/#log-targets) · [Edge DevTools Protocol](https://learn.microsoft.com/en-us/microsoft-edge/devtools/protocol/) · [Tauri Capabilities](https://v2.tauri.app/security/capabilities/)

## 工具与证据

下表是拟议能力，名称为评审用。UI 操作由技能调用宿主原生工具，最终工具划分接受评审。Yunfeng 中现行 Vitest 与业务测试安排沿用。

| 操作 | 入参与返回语义 |
| --- | --- |
| `session` | 确认项目后发现、绑定或显式启动。返回会话 ID、规范化工作树、可执行文件、PID 与启动时间、窗口及 WebView 标识、构建模式和能力。状态含当前编译代次。停止只作用于本插件拥有的开发会话 |
| `observe` | 传会话 ID、来源、起始游标及读取上限。返回分页日志、运行状态、截图或标识。每条带时间、代次、证据层和截断计数。可见内容不进入后台持续录屏 |
| `interact` | 技能检查会话代次与当前截图或控件树版本，向原生工具发一个有明确目标的动作。匹配优先使用控件角色和名称。动作结果包含回读状态和证据 ID |
| `measure` | 运行已登记的只读或测试数据场景，传样本/并发/时长上限。返回进行状态、取消凭证、样本量、原始记录与摘要；场景中途换代则标记该次样本无效 |
| `report` | 按会话和采样轮次生成带版本、时间、环境、复现步骤与附件位置的 Markdown/JSON。可以将同一场景两次运行并排比较 |

绑定开发实例核对工作树、开发启动链、二进制路径、进程启动时间、窗口及实际 WebView 归属。全局安装提供发现入口，具体授权绑定本次工作树和开发会话。遇到多个候选或从热重载遗留的旧目标时，显示候选或陈旧原因，等重新绑定。已有独立浏览器中的 Vite 页标为前端预览。项目未声明真实 IPC 证据时，只记录可见反馈或已有后端事件。

普通诊断可在开发实例上启用。应用内探针要求明确开发构建和宿主启用条件，生产构建与打包调试构建分别验证。MCP 只接收有限操作，原生控制沿用 Codex 的操作权限。截图与日志只保存本次选定的范围，对令牌、配对码、请求认证字段及可能含秘密的 URL 脱敏。原始报告落在明确的本机目录，开发产物与诊断数据按宿主路径安排落在非系统盘。 [Tauri 开发条件](https://v2.tauri.app/develop/debug/#development-only-code) · [Runtime Authority](https://v2.tauri.app/security/runtime-authority/)

## 性能测试

| 测量 | 建议口径 |
| --- | --- |
| 启动与热重载 | 分开记录前端开发服务器、Rust 构建和应用运行。应用启动从进程创建到首窗，再到项目定义的可操作标记。冷启动、热启动、Vite HMR、Rust 进程重建分组，使用固定开发配置 |
| IPC | 在 WebView 用单调时钟记录请求往返，在 Rust 单独记录 handler 和下游耗时，通过请求标识关联。先做空操作基线，再测现有只读业务。固定载荷、并发和超时，输出样本数、p50、p95 与失败数 |
| 交互和帧 | 固定窗口大小、DPI 和输入步骤，记录点击到目标状态可见的耗时。WebView 的帧回调衡量渲染节奏，需要核对系统呈现时使用 Windows ETW/WPR。截图只用于核对视觉结果 |
| CPU 与内存 | 分别记录 Rust 宿主、WebView2 浏览器/渲染进程、Node 服务和 Vite/Cargo 的角色、PID 与采样区间。报告 CPU 时间差和 Windows Working Set、Private Bytes；标注共享或归属不明的进程 |

首次对比先固定机器、提交、构建模式、WebView2 版本、数据和场景，并记录探针开销。建议回归基线使用冷、热各至少 20 次启动，IPC 按设置选 200 至 1000 次，交互采样 30 秒，资源采样空闲和活动场景各 60 秒。小样本回放保留原始值，性能门槛从稳定基线拟定。开发态结果单独报告。 [WebView2 性能](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/performance) · [Windows Performance Recorder](https://learn.microsoft.com/en-us/windows-hardware/test/wpt/windows-performance-recorder)

## 官方资料索引

| 文档 | 在本设计中的用途 |
| --- | --- |
| [Tauri 开发](https://v2.tauri.app/develop/) · [Vite 集成](https://v2.tauri.app/start/frontend/vite/) · [CLI](https://v2.tauri.app/reference/cli/) | `tauri dev`、前端地址、开发构建及生命周期 |
| [Tauri 调试](https://v2.tauri.app/develop/debug/) · [日志](https://v2.tauri.app/plugin/logging/) | 分辨 Rust 终端与平台 WebView 控制台，设置日志目的地与级别 |
| [Tauri 插件开发](https://v2.tauri.app/develop/plugins/) · [Capabilities](https://v2.tauri.app/security/capabilities/) | 可选应用内探针的注册位置与权限模型 |
| [WebDriver](https://v2.tauri.app/develop/tests/webdriver/) · [WebdriverIO Tauri 测试插件](https://webdriver.io/docs/desktop-testing/tauri/plugin-setup) | 后续自动化回归。直接 `tauri-driver` 支持 Windows/Linux。跨平台嵌入式方案需单独准备测试构建 |
| [WebView2 调试](https://learn.microsoft.com/en-us/microsoft-edge/webview2/how-to/debug-visual-studio-code) · [性能与 ETW](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/performance) | Windows Console、WebView 进程识别和深度性能分析 |

## 首版验收

1. 在 Codex 用户级安装一次，使用当前 Yunfeng 项目与一个独立 Tauri 测试项目核对标准入口发现、项目覆盖和会话隔离。在 Yunfeng 发现或启动开发实例，记录 Vite、编译、窗口和业务就绪各自状态。捕获可识别的编译、宿主服务与 WebView 标记，验证缺少来源时的提示。
2. 截取真实窗口，通过指定的无副作用控件完成一次交互并回读。使用测试数据做一次具有真实 IPC 回执的操作，保留窗口、WebView、IPC 和日志各自的证据。
3. 在测试工作树单独修改一处前端内容和一次 Rust 诊断标记。核对 HMR 与 Rust 重建，旧代次不应再接收动作。新窗口上的可用状态可复查。
4. 在同一环境完成一次启动或 IPC 基线与同场景复测，输出真实样本、失败率和截图。用错误窗口、安装版进程、重复实例、过期代次和取消任务验证拒绝与回收。

首版覆盖以上整条流程。具体平台范围、可选探针及是否加入长期自动化回归在完成基线后评审。
