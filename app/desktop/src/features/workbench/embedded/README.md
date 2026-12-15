# 嵌入式工作台

开发与科研任务通过 `?task=<任务标识>&view=embedded` 打开。TaskSurface 保留现有任务对话和输入区，Columns 负责三栏显隐与窄屏切换。Instruments 查询[本机硬件服务](../../../../../../docs/api/2026-12-15-hardware-service.md)并区分进程握手与设备连接。

在仓库根目录运行 `pnpm --dir app/desktop exec vitest run --environment jsdom tests/embedded.test.tsx tests/bio.test.tsx`。浏览器复核时检查工作区展开下的 1280 像素三栏和 880 像素单栏，切换 CAN 后恢复宽屏并返回对话。

在团队的程序成员详情中关联当前任务，再点任务标题打开工作台。ProgramTasks 只显示本机可见的任务，ProgramTree 同时匹配宿主和成员。关联不代表可执行。参见 `tests/program-tasks.test.tsx`。

选择已关联的程序后，SerialConsole 列出设备站为本任务启动的采集。点击通道可同时观察多条串口，暂停、过滤和十六进制切换只影响该通道的显示。
