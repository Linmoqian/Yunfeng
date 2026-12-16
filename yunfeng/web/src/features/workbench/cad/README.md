# AI CAD 工作台

开发或科研任务右栏选择 AI CAD 工作台，也可用 `?task=<任务标识>&view=cad`。打开时以毫米生成示例安装板。输入需求并发送时，需求和编辑器脚本一起进入当前任务对话。只识别已完成助手回复中的 sculta 或 sculta-pipe 围栏，点击载入后可修改，点击预览才执行。脚本为临时草稿，离开面板前请复制保留。任务对话沿用原有保存策略。

使用 [Sculta 0.4.7](https://www.npmjs.com/package/sculta-3d/v/0.4.7)（[GPL-3.0-or-later](https://github.com/wrong-nebula/sculta/blob/main/LICENSE)）。发布前需复核许可兼容性和源码提供要求。WASM 在独立浏览器 Worker 内按需运行，每次重建场景，超时退出。检查每个零件的包围盒及水密性，导出整个场景。编辑、失败或切换任务后不得导出旧结果。水密性不能证明装配公差或可制造性。
