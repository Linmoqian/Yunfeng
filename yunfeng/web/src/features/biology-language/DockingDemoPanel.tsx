/* 查看内置对接姿势并调用桌面端的固定 AutoDock Vina 作业。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Button, Select } from "antd";
import { Play } from "lucide-react";
import { useState } from "react";
import { DOCKING_DEMO_META, DOCKING_DEMO_POSES, readDemoDockingPoses } from "./dockingDemo";
import { MoleculeViewport } from "./MoleculeViewport";
import styles from "./MolecularWorkbench.module.css";

interface DockingRun {
  engine: string;
  pdbqt: string;
}

export function DockingDemoPanel() {
  const [run, setRun] = useState<{ engine: string; poses: ReturnType<typeof readDemoDockingPoses> }>();
  const [selected, setSelected] = useState(0);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const desktop = isTauri();
  const poses = run?.poses ?? DOCKING_DEMO_POSES;
  const pose = poses[selected];

  async function calculate() {
    if (!desktop || running) return;
    setRunning(true);
    setError("");
    try {
      const result = await invoke<DockingRun>("biology_run_demo_docking");
      setRun({ engine: result.engine, poses: readDemoDockingPoses(result.pdbqt) });
      setSelected(0);
    } catch (reason) {
      const message = typeof reason === "object" && reason !== null && "message" in reason ? reason.message : reason;
      setError(typeof message === "string" ? message : "对接未完成，检查 Vina 配置后重试。");
    } finally {
      setRunning(false);
    }
  }

  return <section aria-label="分子对接示例">
    <div className={styles.metadata}>
      <span><strong>c-Abl 与伊马替尼</strong> <a href={DOCKING_DEMO_META.pdbUrl} target="_blank" rel="noreferrer">PDB 1IEP</a></span>
      <span>{run ? `本次复算 · ${run.engine}` : `内置计算结果 · ${DOCKING_DEMO_META.engine} ${DOCKING_DEMO_META.version}`}</span>
    </div>
    <div className={styles.dockingControls}>
      <Select aria-label="对接姿势" value={selected} onChange={setSelected} options={poses.map((item, index) => ({
        value: index, label: `姿势 ${index + 1} · ${item.affinity.toFixed(2)} kcal/mol`,
      }))} />
      <Button icon={<Play size={15} />} onClick={() => void calculate()} loading={running} disabled={!desktop}>重新对接</Button>
    </div>
    {running && <p className={styles.hint} role="status">正在本机计算对接姿势…</p>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    {pose && <MoleculeViewport structure={pose.structure} label={`对接姿势 ${selected + 1}`} />}
    <footer className={styles.metadata}>
      <span>Vina 评分为计算估计。视口显示配体与受体口袋。</span>
      {!desktop && <span>桌面端可用 Vina 复算。</span>}
    </footer>
  </section>;
}
