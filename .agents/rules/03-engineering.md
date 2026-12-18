# 工程结构与代码约束

- 模块目录组织与运行命令以 [项目说明](../../README.md) 和 [客户端说明](../../yunfeng/README.md) 为准；避免在根目录堆积文件，子目录按需附简短 `README.md`。
- 源码文件顶部注明功能、`Created on <日期>` 与 `@author: https://github.com/Linmoqian`。注释解释约束、风险与取舍并随行为同步更新；`TODO`/`FIXME` 写明原因和可执行后续条件；禁止保留大段注释代码（见[注释规范](../../docs/development/code-comments.md)）。
- UI、状态编排和短任务默认单线程异步 I/O，CPU 并行须有实测依据并限制并发与背压。禁止跨 `await` 持锁；长任务须支持取消、超时和退出回收（见[并发规范](../../docs/development/concurrency.md)）。
