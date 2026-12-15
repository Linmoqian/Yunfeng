# 嵌入式工作台

开发与科研任务通过 `?task=<任务标识>&view=embedded` 打开。TaskSurface 保留现有任务对话和输入区，Columns 负责三栏显隐与窄屏切换。Instruments 查询[本机硬件服务](../../../../../../docs/api/2026-12-15-hardware-service.md)并区分进程握手与设备连接。

在仓库根目录运行 `pnpm --dir app/desktop exec vitest run --environment jsdom tests/embedded.test.tsx tests/bio.test.tsx`。浏览器复核时检查工作区展开下的 1280 像素三栏和 880 像素单栏，切换 CAN 后恢复宽屏并返回对话。
