# 科研任务中的生物信息学工作台

2026-12-15 · Agent-Assisted Scientific Exploration

## 研究者的观察路径

在科研任务搜索大豆基因，核对物种、参考组装、同名候选和转录本。在染色体上查看邻近基因，沿剪接后的 RNA、CDS 和蛋白质进入可用结构。选中一个区间，直接问「这里为什么没有结构」，从回答返回当时的位置和证据。Agent 可以聚焦并添加可撤销备注。重开任务后保留观察位置。没有可靠对应时，独立视图仍能使用。

```text
任务  研究对话 / 关系图 / 生物工作台    数据库检索  离线样例  导入
对象树与图层 | 单个活动 Mol* 视口、结构类型、图例 | 任务对话
显隐和顺序   | JBrowse 染色体概览与区间          | 选区问答
颜色与来源   | DNA / RNA / 蛋白、Saguaro 轨道   | 引用与操作回执
物种 · 组装 · 坐标 · 对应状态 · 保存状态
```

侧栏可折叠，主视图区和任务对话可调整，窄屏上下排列。键盘可定位和返回，控件具备中文名称。遵循云枫 UI、Ant Design Token 和 CSS Modules。GIS 的图层管理用于独立控制注释，IDE 的 Source Mapping 用于保留跳转来源及历史。

## 组件与数据流

```mermaid
flowchart LR
  Agent --> Runtime --> Commands
  User --> Commands --> Workspace
  Workspace --> Mapping --> Views[Mol* / Saguaro / JBrowse]
  Views --> Selection --> Workspace
  Files --> Objects
  Databases --> Objects --> Mapping
  Workspace --> TaskStore --> SSE --> Workspace
```

- BioObject 绑定稳定编号、物种、参考版本和关联对象。DataProvenance 记录原文件或公开记录、版本、取得时间、校验值和任务。外部记录属于数据，不能指挥 Agent。
- BioLocation 绑定坐标系、版本和区间。内部零基半开，BED 原样，GFF3 和用户界面一基闭合。CoordinateMapping 依据指定转录本按链方向排列外显子，保留跨剪接的分段。只映射有证据的 CDS，非编码、内含子、部分覆盖、多个候选分别报告。组装不符立即停止联动。
- 蛋白质对应结构须核对序列版本与 SIFTS 或确切序列证据。保存模型、label/auth 链、标准与作者编号和插入码，区分未解析和无对应。仅有明确预测置信度证据才展示 0–100 的 pLDDT 曲线、分级色和低于 70 的区域。实验 B 值不推断置信度。
- AnnotationTrackProvider 声明目标、坐标、区间或数值、来源和读取范围。轨道可注册、查询、卸载。工具提供声明式记录，无脚本执行权。Brushing and Linking 将悬停、ScientificSelection、ScientificMarker 和 Agent 聚焦分离，用户操作优先。
- ScientificWorkspace 在现有任务内保存多个对象的视角、选区、标记、图层和问答。任务隔离的内容引用承载大文件，事件只发送更新摘要。按可见区间加载、取消过期请求，切走释放 WebGL。旧任务按需创建，损坏引用提示重新加载。
- Pi 通过受控命令读取工作空间和选区，聚焦、高亮、显隐、注册轨道、添加标记及撤销。校验任务、对象、版本、操作标识和活动视图，实际界面回执决定操作结果。问答固定发送时的选区，引用可回跳。仅「加入研究目标」走科研指令路径。
- 检索只使用用户查询及公开编号、区间。模型默认仅收公开编号、位置和核实的证据摘要。私有内容先预览，按任务、服务商、对象和字段持久授权，扩大范围重新确认，撤销后立即停止发送。推断和实测记录分开。

## 决策与验收追踪

|决策|可观察结果|实施单元|
|---|---|---|
|Q1|任务内并排操作并可返回关系图和对话|BIO-02|
|Q2|全部能力一起验收|BIO-14|
|Q3|按名称检索，歧义可选|BIO-04|
|Q4|用户优先，Agent 标记可撤销|BIO-11|
|Q5|问答不改研究目标|BIO-12|
|Q6|整条染色体、多基因与指定转录本联动|BIO-07、BIO-10|
|Q7|UniProt、RCSB PDB、AlphaFold DB、PDBe SIFTS、Ensembl 及离线入口|BIO-03、BIO-04|
|Q8|多对象单视口，重开恢复|BIO-13|
|Q9|常规和大数据分别测量|BIO-14|
|Q10|Ensembl Plants 与农作物浏览|BIO-10|
|Q11|FASTA、PDB/mmCIF、GFF3/BED、来源 JSON 与工具轨道|BIO-03、BIO-05、BIO-06、BIO-08、BIO-09|
|Q12|任务内获准字段免重复确认|BIO-12|
|Q13|先量依赖，懒加载三库，沿用任务组件与缓存|BIO-01|
|Q14|选区 P95 ≤100 ms，旋转中位 ≥30 FPS，整染色体、1 Mb、10 万原子先建基线|BIO-14|
|Q15|重点大豆 Glycine_max_v2.1、拟南芥 TAIR10，另测水稻 IRGSP-1.0、人和小鼠|BIO-14|
|Q16|授权重启有效，换服务商或对象失效|BIO-12、BIO-13|
|Q17|查询、用户操作、任务组件、第三方轨道四处独立检验|BIO-01 至 BIO-14|
|Q18|Windows 原生和真实模型必验，数据库允许冻结公开记录|BIO-14|
|Q19|设计、执行文档依次核对，再逐行为红绿测试|全部|
