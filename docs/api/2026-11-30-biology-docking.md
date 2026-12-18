# biology_run_demo_docking

## 接口元信息

| 项目 | 内容 |
| --- | --- |
| 接口标识 | `biology_run_demo_docking` |
| 用途 | 在本机复算 1IEP 分子对接教学示例 |
| 调用方 | 桌面主窗口的「生物学研究语言」工具 |
| 提供方 | Tauri 桌面壳的分子对接模块 |
| 类型 | 异步 Tauri command |
| 权限 | `default` capability 中的 `allow-biology-run-demo-docking` |
| 稳定性 | 实验性 |
| 引入版本 | 0.1.0 开发版 |
| 维护方 | Yunfeng 桌面工作台 |

## 请求

调用不带参数。受体、配体和搜索范围来自固定的上游教学样例。

## 响应

| 字段 | 类型 | 必定返回 | 约束 | 说明 |
| --- | --- | --- | --- | --- |
| `engine` | string | 是 | 来自本次 Vina 输出 | 实际使用的引擎标识 |
| `pdbqt` | string | 是 | 包含姿势记录和各自的 Vina 评分 | 各姿势的配体坐标，单位 Å，评分单位 kcal/mol |

## 错误码

错误响应包含稳定的 `code` 与面向使用者的 `message`。

| 代码 | 含义 | 可重试 | 处理建议 |
| --- | --- | --- | --- |
| `VINA_NOT_FOUND` | 本机未找到 Vina | 配置后 | 安装官方 CLI 并配置可执行程序 |
| `VINA_CONFIG_INVALID` | 引擎路径配置无效 | 修正后 | 使用官方 Vina 可执行文件的绝对路径 |
| `DOCKING_BUSY` | 已有示例计算 | 结束后 | 等待当前计算完成 |
| `DOCKING_FORBIDDEN` | 调用窗口无权限 | 否 | 从云枫桌面主窗口操作 |
| `DOCKING_TIMEOUT` | 超过本次运行时限 | 是 | 检查本机负载后手动重试 |
| `DOCKING_IO_ERROR` | 临时输入或输出无法访问 | 视原因 | 检查本机临时目录 |
| `DOCKING_PROCESS_FAILED` | Vina 进程失败 | 视原因 | 核对官方 CLI 版本和安装 |
| `DOCKING_OUTPUT_INVALID` | 结果缺失、格式不符或超出大小限制 | 视原因 | 核对引擎配置 |
| `DOCKING_CANCELLED` | 作业已随关闭取消 | 重开后 | 在桌面主窗口重新发起 |

## 权限与安全

只允许主窗口按固定参数运行本机程序。应用从 `YUNFENG_VINA_BIN` 或启动环境的 `PATH` 查找引擎。计算的输入和输出位于隔离的临时目录，结束后清理。

## 行为约束

主窗口一次运行一个复算作业。使用固定种子，结果可按姿势查看。失败时界面保留上一次可查看的结果，并显示当次错误。浏览器可读取内置结果，复算由桌面壳执行。评分用于比较本次计算姿势。 [官方示例](https://autodock-vina.readthedocs.io/en/latest/docking_basic.html) · [引擎安装](https://autodock-vina.readthedocs.io/en/stable/installation.html)

## 调用示例

```ts
const run = await invoke<{ engine: string; pdbqt: string }>("biology_run_demo_docking");
```

## 兼容性与变更记录

2026-11-30 加入固定教学示例的桌面复算入口。
