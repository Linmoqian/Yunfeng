/* 任务专业工作台入口，复用原任务对话与输入区。
 * Created on 2026-12-16
 * @author: https://github.com/Linmoqian
 */
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { BioPanel } from "../bio/BioPanel";
import { CadPanel, type Chat } from "../cad/CadPanel";
import { Box, CircuitBoard } from "lucide-react";
import styles from "./Embedded.module.css";
import { Columns, useColumns } from "./Columns";
import { Devices, Instruments } from "./Instruments";
import { useProgramTree } from "./ProgramTree";
import { DiagnosisSlot } from "./Diagnosis";

type Props = { conversation?: Chat; sending?: boolean; dock?: HTMLElement | null; taskId?: string; research: boolean; onGoal: (text: string) => void; children: ReactNode };

function selectedTask() {
  const params = new URLSearchParams(window.location.search);
  return ["embedded", "cad"].includes(params.get("view") ?? "") ? { task: params.get("task"), view: params.get("view") } : null;
}

export function TaskSurface({ dock, taskId, research, onGoal, conversation, sending, children }: Props) {
  const [selected, setSelected] = useState(selectedTask);
  useEffect(() => {
    const restore = () => setSelected(selectedTask());
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  const open = Boolean(taskId && taskId === selected?.task);
  const layout = useColumns();
  const [slot, mount] = useState<HTMLDivElement | null>(null);
  function change(next: "embedded" | "cad" | null) {
    const url = new URL(window.location.href);
    if (url.searchParams.get("task") === taskId) {
      if (next) url.searchParams.set("view", next);
      else for (const field of ["view", "node", "program"]) url.searchParams.delete(field);
      window.history.replaceState(window.history.state, "", url);
    }
    setSelected(next && taskId ? { task: taskId, view: next } : null);
  }
  const tools = taskId && dock !== null && <div className={styles.tools} data-task-tools>
    {!open && <button type="button" className={styles.entry} onClick={() => change("embedded")}>
      <CircuitBoard size={15} aria-hidden />嵌入式工作台
    </button>}
    {!open && <button type="button" className={styles.entry} onClick={() => change("cad")}>
      <Box size={15} aria-hidden />AI CAD 工作台
    </button>}
    {open && selected?.view === "cad" && <CadPanel key={taskId} conversation={conversation}
      sending={sending} onGoal={onGoal} close={() => change(null)} />}
    {!open && research && <BioPanel key={taskId} taskId={taskId} onGoal={onGoal} />}
    {open && selected?.view === "embedded" && <section className={styles.workbench} aria-label="嵌入式工作台">
      <Columns layout={layout} close={() => change(null)} />
      <div ref={mount} className={styles.diagnosis} />
      <DiagnosisSlot.Provider value={{slot, reveal: () => {
        if (!layout.visible("content")) layout.toggle("content");
      }}}>
        <Panes key={taskId} taskId={taskId} layout={layout} />
      </DiagnosisSlot.Provider>
    </section>}
  </div>;
  return <>
    <div className="focus-panel__body">{children}</div>
    {dock ? createPortal(tools, dock) : tools}
  </>;
}

function Panes({ taskId, layout }: { taskId: string; layout: ReturnType<typeof useColumns> }) {
  const { source, tree } = useProgramTree(taskId);
  return <>
    <section className={styles.devices} hidden={!layout.visible("devices")} aria-label="程序与设备">
      <Devices />
      {tree}
    </section>
    <section className={styles.content} hidden={!layout.visible("content")} aria-label="通道与操作">
      <Instruments taskId={taskId} source={source} />
    </section>
  </>;
}
