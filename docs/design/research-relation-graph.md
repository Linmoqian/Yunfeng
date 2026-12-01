# 科研关系图谱

在科研任务会话中打开「研究分支关系图」，可以从左向右查看当前研究目标及其分支。图谱读取任务快照中的目标、分组、探索和实验。同一根分支的节点排列在相邻行，分支之间留出空白。

![文件压缩方案对比示例中的研究目标及其两个分组](../architecture/research-relation-graph.png)

[可编辑 Excalidraw](../architecture/research-relation-graph.excalidraw) · [SVG](../architecture/research-relation-graph.svg)

## 节点与关系

| 节点 | 图形 | 对应数据 |
| --- | --- | --- |
| 研究目标 | 椭圆 | 当前任务的根目标 |
| 目标分组 | 浅色圆角矩形 | 服务端已有的分组 |
| 探索 | 卡片内的菱形标记 | 探索任务 |
| 实验 | 圆角矩形 | 实验任务及其状态 |

箭头从父节点指向子节点，只使用科研决策快照中的 `parent`。菱形标记表示探索类型。上下位置表示归属的分支，兄弟节点的执行先后由科研 Runtime 决定。缺失父节点或形成环的节点单独显示，画布提示关系异常。

点击节点可展开原有状态、验收、指标和相关性胶囊。相关性建议可用于定位另一节点。工程师操作画布时，Agent 聚焦依照现有让权规则处理。画布继续复用 React Flow 和共享 `BranchNode`，任务快照和组件 API 提供真实的节点关系、状态与焦点。 [科研运行接口](../api/2026-10-15-research-runtime.md) · [科研图谱组件](../../app/desktop/src/features/workbench/components/ResearchGraph.tsx)

## 示例图维护

示例图稿按架构图维护插件的职责拆分组织。Skill 约定形状、配色、稳定标识和评审方式，Excalidraw 编辑器供工程师调整，MCP 按读取的版本更新图元。更新后复核源图，并导出同版 SVG 和 PNG。项目架构图索引集中链接示例和设计说明。 [架构图索引](../architecture/README.md)

设计图稿表达项目关系图谱的阅读方式。产品画布由当前科研任务的服务端快照生成，组件 API 负责查看、聚焦和关系写入时的版本校验。
