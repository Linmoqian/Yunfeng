/* 任务专业工作台入口，复用原任务对话与输入区。
 * Created on 2026-12-16
 * @author: https://github.com/Linmoqian
 */
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { BioPanel } from "../bio/BioPanel";
import { CircuitBoard } from "lucide-react";
import styles from "./Embedded.module.css";
import { Columns, useColumns } from "./Columns";
import { Devices, Instruments } from "./Instruments";
import { useProgramTree } from "./ProgramTree";
import { DiagnosisSlot } from "./Diagnosis";

type Props = { dock?: HTMLElement | null; taskId?: string; research: boolean; onGoal: (text: string) => void; children: ReactNode };

function selectedTask() {
  const params = new URLSearchParams(window.location.search);
  return params.get("view") === "embedded" ? params.get("task") : null;
}

export function TaskSurface({ dock, taskId, research, onGoal, children }: Props) {
  const [selected, setSelected] = useState(selectedTask);
  useEffect(() => {
    const restore = () => setSelected(selectedTask());
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  const open = Boolean(taskId && taskId === selected);
  const layout = useColumns();
  const [slot, mount] = useState<HTMLDivElement | null>(null);
  function change(next: boolean) {
    const url = new URL(window.location.href);
    if (url.searchParams.get("task") === taskId) {
      if (next) url.searchParams.set("view", "embedded");
      else for (const field of ["view", "node", "program"]) url.searchParams.delete(field);
      window.history.replaceState(window.history.state, "", url);
    }
    setSelected(next && taskId ? taskId : null);
  }
  const tools = taskId && dock !== null && <div className={styles.tools} data-task-tools>
    {!open && <button type="button" className={styles.entry} onClick={() => change(true)}>
      <CircuitBoard size={15} aria-hidden />嵌入式工作台
    </button>}
    {!open && research && <BioPanel key={taskId} taskId={taskId} onGoal={onGoal} />}
    {open && <section className={styles.workbench} aria-label="嵌入式工作台">
      <Columns layout={layout} close={() => change(false)} />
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
