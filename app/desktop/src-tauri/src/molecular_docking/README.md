# 教学分子对接

主工作台调用 `biology_run_demo_docking` 复算固定的 1IEP 示例。用 `YUNFENG_VINA_BIN` 指定本机可信 Vina 可执行文件的绝对路径，也可在 PATH 中提供 `vina`。修改进程环境后重新启动云枫。

单次运行使用专用临时目录，保留真实的 PDBQT 姿势与 Vina 版本。运行超时或退出应用时回收进程。示例输入来自上游固定版本。[示例来源](fixtures/README.md)
