# 嵌入式工作台

开发与科研任务通过 `?task=<任务标识>&view=embedded` 打开。TaskSurface 保留现有任务对话和输入区，Columns 负责三栏显隐与窄屏切换。Instruments 查询[本机硬件服务](../../../../../../docs/api/2026-12-15-hardware-service.md)并区分进程握手与设备连接。

在仓库根目录运行 `pnpm --dir app/desktop exec vitest run --environment jsdom tests/embedded.test.tsx tests/bio.test.tsx`。浏览器复核时检查工作区展开下的 1280 像素三栏和 880 像素单栏，切换 CAN 后恢复宽屏并返回对话。

在团队的程序成员详情中关联当前任务，再点任务标题打开工作台。ProgramTasks 只显示本机可见的任务，ProgramTree 同时匹配宿主和成员。关联不代表可执行。参见 `tests/program-tasks.test.tsx`。

选择已关联的程序后，SerialConsole 列出设备站为本任务启动的采集。点击通道可同时观察多条串口，暂停、过滤和十六进制切换只影响该通道的显示。

点击串口时间戳冻结画面，再点另一批次确定区间，填写标记保存。过滤只改变显示。主动录制从设备仍保留的第一批开始，最高 8 MiB。进入“证据”查看缺口和停止原因，按需停止或回放。关闭工作台不会终止录制。

在证据回放中点“选区提问”，在任务对话栏调整批次并预览本次发给模型的数据。明确授权后才发出。问答记录按原始证据引用回跳，迟到回答不会自动选择另一片段。
