/* LianAgent 的固定工作台标签与工具扩展中心，接入 Yunfeng 任务列表。
 * Created on 2026-12-16
 * @author: https://github.com/Linmoqian
 */
import { Button, Checkbox, Dropdown, Modal, Tabs } from "antd";
import { ChevronDown, ChevronRight, ExternalLink, FolderOpen, ListTodo, Maximize2, MonitorSmartphone, Plus, Terminal, X } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { WORKBENCH_TOOLS } from "../workbenchTools";
import { SESSION_ENTER } from "../workspaceMotion";
import type { TaskSummary } from "../taskPresentation";
import shell from "./WorkspaceShell.module.css";
import styles from "./UtilityPanels.module.css";
import { isSharedComponent, openComponentWindow, sharingError } from "../services/componentSharing";
import { SharedUtility } from "./SharedUtility";
import { RESEARCH_MATERIAL_MIME } from "../research-tools/researchMaterials";
import { usePaperDrop } from "../hooks/usePaperDrop";
import { WorkbenchTaskQueue } from "./WorkbenchTaskQueue";
import type { QuickOpenFilter } from "./WorkspaceQuickOpen";
const TerminalPanel = lazy(() => import("./TerminalPanel").then((module) => ({ default: module.TerminalPanel })));

export function WorkspaceWorkbench({ tasks, activeId, onOpen, onBrowse, onUtility, infoRef, onPaperMaterialDrop }: {
  tasks: TaskSummary[]; onOpen: (task: TaskSummary) => void; onUtility: (id: string, title: string) => void;
  activeId?: string | null; onBrowse: (filter: QuickOpenFilter) => void;
  infoRef: (node: HTMLDivElement | null) => void;
  onPaperMaterialDrop?: (transfer: DataTransfer) => void | Promise<void>;
}) {
  const [active, setActive] = useState("task");
  const [tools, setTools] = useState<string[]>(["resources", "writing"]);
  const [collapsed, setCollapsed] = useState<string[]>(["resources", "writing"]);
  const [manage, setManage] = useState(false);
  const [shareError, setShareError] = useState("");
  const [terminalOpened, setTerminalOpened] = useState(false);
  const reduced = useReducedMotion();
  const paperDrop = usePaperDrop(
    (transfer) => Boolean(onPaperMaterialDrop) && transfer.types.includes(RESEARCH_MATERIAL_MIME),
    (transfer) => { void onPaperMaterialDrop?.(transfer); },
  );
  const tabDefinitions = [
    { id: "task", label: "任务", icon: ListTodo },
    { id: "files", label: "文件", icon: FolderOpen }, { id: "devices", label: "设备", icon: MonitorSmartphone },
    { id: "terminal", label: "终端", icon: Terminal },
  ];
  return <div className={[styles.pane,styles.workbench].join(" ")}>
    <div className={styles.sectionTitle} data-workbench-content><Tabs tabBarGutter={2} size="small" activeKey={active} onChange={(id) => { setActive(id); if (id === "terminal") setTerminalOpened(true); }} items={tabDefinitions.map((tab) => ({ key: tab.id, label: <span title={tab.label} aria-label={tab.label}><tab.icon size={14} aria-hidden />{tab.label}</span> }))} />
      <Dropdown trigger={["click"]} menu={{ items: [...WORKBENCH_TOOLS.map((tool) => ({ key: tool.id, label: tool.label, icon: <tool.icon size={14} />, disabled: tools.includes(tool.id) })), { type: "divider" }, { key: "manage", label: "工作台拓展中心" }], onClick: ({ key }) => {
        if (key === "manage") setManage(true); else { setTools((current) => [...current, key]); setActive("task"); }
      } }}><button className={shell.iconButton} type="button" aria-label="添加或管理工具" title="添加或管理工具"><Plus size={16} /></button></Dropdown>
    </div>
    <div className={styles.rail} data-workbench-rail>{tabDefinitions.map((tab) => <button key={tab.id} className={shell.iconButton} type="button" title={tab.label} aria-label={`查看${tab.label}`} onClick={() => { setActive(tab.id); onUtility(tab.id === "task" ? "board" : tab.id === "terminal" ? "tool-terminal" : `workbench-${tab.id}`, tab.id === "task" ? "任务栏" : tab.label); }}><tab.icon size={16} /></button>)}</div>
    <div ref={infoRef} data-workbench-content hidden={active !== "task"} className={styles.taskSlot} />
    {shareError && <p role="alert" className={styles.hint}>{shareError}</p>}
    <div className={styles.terminalStage} data-workbench-content hidden={active !== "terminal"}>{active === "terminal" && <div className={styles.sectionTitle}><strong>终端</strong><button className={shell.iconButton} type="button" aria-label="在中央打开终端" title="在中央打开终端" onClick={() => { onUtility("tool-terminal", "终端"); setActive("task"); }}><Maximize2 size={14} /></button></div>}{terminalOpened && <Suspense fallback={<p role="status">正在加载终端…</p>}><TerminalPanel visible={active === "terminal"} /></Suspense>}</div>
    <motion.div data-workbench-content key={active} initial={reduced ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={SESSION_ENTER}>
      {active === "task" && <>
        <div className={styles.sectionTitle}><strong>任务动态</strong><button className={shell.iconButton} type="button" aria-label="打开任务看板" onClick={() => onUtility("board", "任务看板")}><Maximize2 size={14} /></button></div>
        <WorkbenchTaskQueue tasks={tasks} activeId={activeId} onOpen={onOpen} onBrowse={onBrowse} />
        {tools.map((id) => {
          const tool = WORKBENCH_TOOLS.find((item) => item.id === id);
          if (!tool) return null;
          const closed = collapsed.includes(id);
          return <section className={styles.toolCard} key={id} aria-label={tool.label} {...(id === "writing" ? paperDrop : {})}>
            <header className={styles.toolHeader}>
              <button type="button" className={shell.iconButton} aria-label={`${closed ? "展开" : "收起"}${tool.label}`} aria-expanded={!closed} onClick={() => setCollapsed((current) => closed ? current.filter((item) => item !== id) : [...current, id])}>{closed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}</button>
              <button type="button" className={styles.toolTitle} aria-label={`打开${tool.label}`} title={`打开${tool.label}`} onClick={() => onUtility(`tool-${id}`, tool.label)}><tool.icon size={15} /><span>{tool.label}</span></button>
              {isSharedComponent(id) && <button type="button" className={shell.iconButton} aria-label={`在独立窗口打开${tool.label}`} title="独立窗口" onClick={() => { setShareError(""); void openComponentWindow(id).catch((reason) => setShareError(sharingError(reason))); }}><ExternalLink size={13} /></button>}
              <button type="button" className={shell.iconButton} onClick={() => setTools((current) => current.filter((item) => item !== id))} aria-label={`移除${tool.label}模块`}><X size={13} /></button>
            </header>
            {!closed && <div className={styles.toolContent}><p className={styles.hint}>{tool.description}</p></div>}
          </section>;
        })}
      </>}
      {active === "files" && <SharedUtility component="resources" />}
      {active === "devices" && <div className={shell.empty}><MonitorSmartphone size={28} strokeWidth={1.6} /><p>个人设备与远程连接</p><Button size="small" onClick={() => onUtility("tool-devices", "设备连接")}>管理设备</Button></div>}
    </motion.div>
    <Modal title="工作台拓展中心" open={manage} onCancel={() => setManage(false)} footer={<Button type="primary" onClick={() => setManage(false)}>完成</Button>} width={620}>
      <div className={styles.resourcesGrid}>{WORKBENCH_TOOLS.map((tool) => <div className={styles.resourceItem} key={tool.id}><tool.icon size={20} /><h3>{tool.label}</h3><p className={styles.hint}>{tool.description}</p><Checkbox checked={tools.includes(tool.id)} onChange={(event) => setTools((current) => event.target.checked ? [...current, tool.id] : current.filter((id) => id !== tool.id))}>添加到工作台</Checkbox></div>)}</div>
    </Modal>
  </div>;
}
