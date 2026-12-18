/* LianAgent 三栏外壳，业务内容由 Yunfeng 插槽提供。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { PanelLeft, PanelRight, RotateCcw } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { AppContextMenu } from "../../../components/context-menu/AppContextMenu";
import { TitleBarContent } from "../../../components/titlebar/TitleBarSlots";
import { useWorkspaceLayout } from "../hooks/useWorkspaceLayout";
import { DEFAULT_LAYOUT, PANEL_SNAP_THRESHOLD } from "../workspaceLayout";
import { DockPanel } from "./DockPanel";
import type { PaperSource } from "./paperSource";
import styles from "./WorkspaceShell.module.css";

type Navigation = ReactNode | ((dismiss: () => void) => ReactNode);

function sidebar(content: Navigation, dismiss: () => void) {
  return typeof content === "function" ? content(dismiss) : content;
}

function DockTarget({ dock }: { dock: ReturnType<typeof useWorkspaceLayout> }) {
  if (!dock.dropSide) return null;
  return <div className={styles.dockTarget} data-side={dock.dropSide}
    onDragOver={event => {
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      event.currentTarget.dataset.over = "true";
    }}
    onDragLeave={event => delete event.currentTarget.dataset.over}
    onDrop={event => {
      event.preventDefault();
      event.stopPropagation();
      dock.setDropSide(null);
      dock.swap();
    }}>
    <span>{dock.dropSide === "right" ? "停靠到右侧" : "停靠到左侧"}</span>
  </div>;
}

function drawerBackdrop(dock: ReturnType<typeof useWorkspaceLayout>) {
  return dock.drawer && <button type="button" className={styles.scrim} aria-label="关闭侧栏" tabIndex={-1} onClick={dock.dismiss} />;
}

export function WorkspaceShell({ route, navigation, workbench, children, tabs, team = false, toolPanels }: {
  route?: string;
  tabs?: ReactNode;
  navigation: Navigation; workbench: ReactNode; children: ReactNode; team?: boolean;
  toolPanels?: {
    leftTitle: string; rightTitle: string; left: ReactNode; right: ReactNode;
    review?: { source: PaperSource; content: ReactNode };
  };
}) {
  const dock = useWorkspaceLayout(route);
  const leftPanel = dock.renderedLayout.reversed ? "workbench" : "navigation";
  const leadingWidth = dock.renderedLayout[`${leftPanel}Open`] ? dock.renderedLayout[leftPanel] + 12 : 6;
  const controls = <>
    <button type="button" aria-label="显示或隐藏工作区" ref={dock.navigation} aria-pressed={dock.layout.navigationOpen} onClick={() => dock.toggle("navigation")} title="显示或隐藏工作区"><PanelLeft size={16} /></button>
    <button type="button" aria-label="显示或隐藏工作台" ref={dock.workbench} aria-pressed={dock.layout.workbenchOpen} onClick={() => dock.toggle("workbench")} title="显示或隐藏工作台"><PanelRight size={16} /></button>
  </>;
  const leftTitle = toolPanels?.leftTitle ?? (team ? "通讯录" : "工作区");
  const reviewSource = toolPanels?.review?.source;
  const rightTitle = reviewSource ? "来源审阅" : toolPanels?.rightTitle ?? (team ? "共享工作台" : "工作台");
  function toolContent(panel: "navigation" | "workbench", title: string, content: ReactNode) {
    if (!toolPanels && !team) return content;
    return <div className={styles.toolPanel}><button className={styles.toolRecall} type="button" onClick={() => dock.setLayout((current) => ({ ...current, [panel]: panel === "navigation" ? 248 : 320, [panel === "navigation" ? "workbenchOpen" : "navigationOpen"]: false }))}>展开{title}</button><div className={styles.toolContent}>{content}</div></div>;
  }
  useEffect(() => {
    const reset = () => dock.reset();
    window.addEventListener("yunfeng-reset-layout", reset);
    return () => window.removeEventListener("yunfeng-reset-layout", reset);
  });
  useEffect(() => {
    if (!reviewSource) return;
    if (dock.narrow) return dock.showDrawer("workbench");
    dock.setLayout((current) => {
      if (current.workbenchOpen && current.workbench > PANEL_SNAP_THRESHOLD) return current;
      const workbench = current.workbench > PANEL_SNAP_THRESHOLD ? current.workbench : DEFAULT_LAYOUT.workbench;
      return { ...current, workbenchOpen: true, workbench };
    });
  }, [reviewSource, dock.setLayout, dock.narrow, dock.showDrawer]);
  return (
    <div className={styles.shell} ref={dock.rootRef} data-resizing={Boolean(dock.resizing)}>
      {tabs && <TitleBarContent leadingWidth={leadingWidth}>{tabs}<div className={styles.topbarControls}>{controls}</div></TitleBarContent>}
      <AppContextMenu extraItems={[
        { key: "navigation", label: dock.layout.navigationOpen ? "收起工作区" : "展开工作区", icon: <PanelLeft size={14} /> },
        { key: "workbench", label: dock.layout.workbenchOpen ? "收起工作台" : "展开工作台", icon: <PanelRight size={14} /> },
        { key: "swap", label: "左右分栏互换" }, { key: "reset", label: "重置分栏布局", icon: <RotateCcw size={14} /> },
      ]} onAction={(key) => { if (key === "swap") dock.swap(); else if (key === "reset") dock.reset(); else if (key === "navigation" || key === "workbench") dock.toggle(key); }}>
        <div className={styles.body}>
          <DockPanel panel="navigation" title={leftTitle} dock={dock}>{toolContent("navigation", leftTitle, toolPanels?.left ?? sidebar(navigation, dock.dismiss))}</DockPanel>
          <DockTarget dock={dock} />
          {drawerBackdrop(dock)}
          <main inert={Boolean(dock.drawer)} className={styles.center} style={{ order: 1 }}>
            {!tabs && <div className={styles.recall}>{controls}</div>}
            {children}
          </main>
          <DockPanel panel="workbench" title={rightTitle} dock={dock} pageOnly={Boolean(reviewSource)}>
            <div className={styles.dockStage} hidden={Boolean(reviewSource)}>{toolContent("workbench", rightTitle, toolPanels?.right ?? workbench)}</div>
            {toolPanels?.review?.content}
          </DockPanel>
        </div>
      </AppContextMenu>
    </div>
  );
}
