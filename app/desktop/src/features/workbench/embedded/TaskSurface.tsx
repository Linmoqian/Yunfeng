/* 任务专业工作台入口，复用原任务对话与输入区。
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { useEffect, useState, type ReactNode } from "react";
import { BioPanel } from "../bio/BioPanel";
import { CircuitBoard } from "lucide-react";
import styles from "./Embedded.module.css";
import { Columns, useColumns } from "./Columns";
import { Devices, Instruments } from "./Instruments";
import { useProgramTree } from "./ProgramTree";
import { DiagnosisSlot } from "./Diagnosis";

type Props = { taskId?: string; research: boolean; onGoal: (text: string) => void; children: ReactNode };

function selectedTask() {
  const params = new URLSearchParams(window.location.search);
  return params.get("view") === "embedded" ? params.get("task") : null;
}

export function TaskSurface({ taskId, research, onGoal, children }: Props) {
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
  return <>
    {!open && taskId && <button type="button" className={styles.entry} data-research={research} onClick={() => change(true)}>
      <CircuitBoard size={15} aria-hidden />嵌入式工作台
    </button>}
    {!open && taskId && research && <BioPanel key={taskId} taskId={taskId} onGoal={onGoal} />}
    <div className={open ? styles.workbench : styles.normal} role={open ? "region" : undefined}
      aria-label={open ? "嵌入式工作台" : undefined}>
      {open && <Columns layout={layout} close={() => change(false)} />}
      {open && taskId && <DiagnosisSlot.Provider value={{slot, reveal: pane => {
        if (!layout.visible(pane)) layout.toggle(pane);
      }}}>
        <Panes key={taskId} taskId={taskId} layout={layout} />
      </DiagnosisSlot.Provider>}
      <div key="conversation" hidden={open && !layout.visible("chat")} className="focus-panel__body"
        role={open ? "region" : undefined} aria-label={open ? "任务对话" : undefined}>
        {open && <div ref={mount} className={styles.diagnosis} />}{children}
      </div>
    </div>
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
