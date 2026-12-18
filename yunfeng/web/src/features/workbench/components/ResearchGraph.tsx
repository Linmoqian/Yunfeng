/* 科研中央关系图：按父子关系横向组织节点，保留缩放和按需详情。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useResearchGraphSummaries } from "../hooks/useResearchGraphSummaries";
import { useResearchGraphComponent } from "../hooks/useResearchGraphComponent";
import { Capsule } from "./Capsule";
import { Button } from "antd";
import { GitFork, MessageSquare, RefreshCw, Scan, ZoomIn, ZoomOut } from "lucide-react";
import { ReactFlow, Handle, Position, MarkerType, type Edge, type Node, type NodeProps, type ReactFlowInstance } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { TaskState } from "../../../services/taskService";
import type { RelevanceControl } from "./ResearchRelevance";
import { ResearchNodeCapsules } from "./ResearchNodeCapsules";
import { ResearchBranchDetails } from "./ResearchBranchDetails";
import { researchNodeInfo, type NodeInfo } from "../researchNodeInfo";
import { layoutResearchGraph, researchNodeText, type ResearchGraphItem } from "../researchGraph";
import styles from "./ResearchGraph.module.css";
import { BranchNode } from "../../../components/common/BranchNode";

type GraphNode = Node<ResearchGraphItem & { agent?: boolean; expanded: boolean; info: NodeInfo; relevance: RelevanceControl; onInspect: (id: string) => void }, "research">;
function ResearchNode({ data }: NodeProps<GraphNode>) {
  const text = researchNodeText(data);
  const { branch, acceptance } = data.info;
  const stateLabel = acceptance ? `${branch.label} · ${acceptance.label}` : branch.label;
  return <div className={styles.nodeShell}>
    <BranchNode title={text.title} summary={text.summary} status={data.status} current={data.current} agent={data.agent} kind={data.kind} expanded={data.expanded}
      label={`${text.title} · ${data.kind === "mission" ? "研究目标" : stateLabel}`}
      meta={data.kind !== "mission" && <span className={styles.nodeState} data-branch={branch.status} aria-hidden="true">
        {branch.label}
        {acceptance && <span className={styles.acceptance} data-acceptance={acceptance.status}> · {acceptance.label}</span>}
      </span>} onClick={() => data.onInspect(data.id)}>
      <ResearchNodeCapsules expanded={data.expanded} info={data.info} relevance={data.relevance} />
      <Handle id="in-left" type="target" position={Position.Left} />
      <Handle id="out-right" type="source" position={Position.Right} />
    </BranchNode>
  </div>;
}
const nodeTypes = { research: ResearchNode };
const options = { hideAttribution: true };
const fitOptions = { padding: 0.1, maxZoom: 1 };
const nodeKinds = [
  ["mission", "研究目标"],
  ["group", "分组"],
  ["explore", "探索"],
  ["execute", "实验"],
] as const;
// 保留只读节点的命中区域；展开由节点按钮处理，避免重复切换。
const keepNodeHitArea = () => {};
export function ResearchGraph({ task, onClose, detailsContainer, acceptingJobId }: {
  task: TaskState; onClose: () => void; detailsContainer?: HTMLElement | null; acceptingJobId?: string;
}) {
  const decision = task.autonomy?.decision;
  const summaries = useResearchGraphSummaries(task.id, task.lastEventSeq, decision, task.autonomy?.phase);
  const [inspected, setInspected] = useState<string | null>(null);
  const flow = useRef<ReactFlowInstance<GraphNode>>(null);
  const graph = useMemo(() => decision ? layoutResearchGraph(decision) : null, [decision]);
  useEffect(() => {
    if (inspected && !graph?.items.some((item) => item.id === inspected)) setInspected(null);
  }, [graph, inspected]);
  const edges = useMemo<Edge[]>(() => graph?.items.flatMap((item) => {
    if (!item.parent) return [];
    const color = item.current ? "var(--yf-brand-primary)" : "var(--research-graph-edge)";
    return [{
      id: `edge-${item.id}`, source: item.parent, target: item.id,
      sourceHandle: "out-right", targetHandle: "in-left", type: "smoothstep",
      style: { stroke: color, strokeWidth: item.current ? 2 : 1.5 },
      markerEnd: { type: MarkerType.ArrowClosed, color, width: 14, height: 14 },
    }];
  }) ?? [], [graph]);
  const control = useResearchGraphComponent(task.id, task.lastEventSeq, async (id) => {
    const item = graph?.items.find((node) => node.id === id);
    if (!item || !flow.current) throw new Error("节点尚未呈现");
    setInspected(id);
    if (!await flow.current.setCenter(item.position.x + 110, item.position.y + 40, { zoom: flow.current.getZoom() })) throw new Error("画布尚未就绪");
  });
  const names = useMemo(() => Object.fromEntries(graph?.items.map((item) => [item.id, researchNodeText(item).title]) ?? []), [graph]);
  const nodes = useMemo(() => graph?.items.map((item): GraphNode => ({
    id: item.id, type: "research", position: item.position,
    data: { ...item, agent: control.agentTarget === item.id, expanded: inspected === item.id, info: researchNodeInfo(task, item.id, acceptingJobId),
      onInspect: (id) => setInspected((previous) => previous === id ? null : id),
      relevance: { task: task.id, node: item.id, revision: task.lastEventSeq, names, inspect: (id) => {
        setInspected(id);
        const target = graph.items.find((node) => node.id === id);
        if (target && flow.current) void flow.current.setCenter(target.position.x + 110, target.position.y + 40, { zoom: flow.current.getZoom() });
      } },
    },
  })) ?? [], [graph, control.agentTarget, inspected, task, names, acceptingJobId]);
  const selected = nodes.find((node) => node.id === inspected);
  function clearInspection(restoreFocus: boolean) {
    if (restoreFocus) control.root.current?.querySelector<HTMLButtonElement>('[data-expanded="true"] > button')?.focus({ preventScroll: true });
    setInspected(null);
  }
  return <section ref={control.root} className={styles.graph} aria-label="科研分支关系图" onKeyDown={(event) => {
    if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
    if (selected) clearInspection(true); else onClose();
  }}>
    <header className={styles.toolbar}><span>研究关系图谱<span className={styles.count}>{decision?.nodes.length ?? 0} 个分支节点</span></span>{summaries.busy && <Capsule>整理节点</Capsule>}{(control.agentTarget || control.yielded) && <Capsule value={control.agentTarget ?? "yielded"}>{control.yielded ? "已让出控制" : "云枫聚焦"}</Capsule>}<div>
      {summaries.error && <Button type="text" size="small" title="节点概述暂未生成，检查模型配置后重试" aria-label="重试节点概述" icon={<RefreshCw size={15} />} onClick={summaries.retry} />}
      <Button type="text" size="small" title="适应画布" aria-label="适应画布" icon={<Scan size={15} />} onClick={() => void flow.current?.fitView(fitOptions)} />
      <Button type="text" size="small" title="放大关系图" aria-label="放大关系图" icon={<ZoomIn size={15} />} onClick={() => void flow.current?.zoomIn()} />
      <Button type="text" size="small" title="缩小关系图" aria-label="缩小关系图" icon={<ZoomOut size={15} />} onClick={() => void flow.current?.zoomOut()} />
      <Button type="text" size="small" title="返回对话" aria-label="返回对话" icon={<MessageSquare size={15} />} onClick={onClose} />
    </div></header>
    <div className={styles.canvas}>
      {graph ? <ReactFlow<GraphNode> nodes={nodes} edges={edges} nodeTypes={nodeTypes}
        onMoveStart={(event) => { if (event) control.yieldControl(); }}
        onNodeClick={keepNodeHitArea} onPaneClick={() => clearInspection(false)}
        onInit={(instance) => { flow.current = instance; }} nodesDraggable={false} nodesConnectable={false} nodesFocusable={false} edgesFocusable={false}
        fitView fitViewOptions={fitOptions} elementsSelectable={false} zoomOnDoubleClick={false} minZoom={0.15} maxZoom={1.5} proOptions={options} />
        : <div className={styles.empty}><GitFork size={24} strokeWidth={1.5} aria-hidden="true" />目标树尚未生成，Agent 规划后会自动呈现。</div>}
      {Boolean(graph?.disconnected) && <p className={styles.warning}>部分节点缺少有效父关系，暂未连线。</p>}
    </div>
    {graph && <ul className={styles.legend} aria-label="节点类型">
      {nodeKinds.map(([kind, label]) => <li key={kind} data-kind={kind}><span aria-hidden="true" />{label}</li>)}
    </ul>}
    {selected && detailsContainer && createPortal(
      <ResearchBranchDetails task={task} nodeId={selected.id} branch={selected.data.info.branch}
        acceptance={selected.data.info.acceptance} onClear={() => clearInspection(true)} />,
      detailsContainer,
    )}
  </section>;
}
