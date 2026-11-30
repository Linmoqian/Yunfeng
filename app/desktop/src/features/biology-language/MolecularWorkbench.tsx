/* 将翻译位点与游离氨基酸三维构象及对接教学入口联动。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { Segmented } from "antd";
import { lazy, Suspense, useState } from "react";
import { AMINO_ACID_STRUCTURES } from "./aminoAcidStructures";
import { MoleculeViewport } from "./MoleculeViewport";
import type { TranslationStep } from "./translationExample";
import styles from "./MolecularWorkbench.module.css";

type Residue = Extract<TranslationStep["translation"], { kind: "residue" }>;
type View = "structure" | "docking";

const DockingDemoPanel = lazy(() => import("./DockingDemoPanel").then((module) => ({ default: module.DockingDemoPanel })));

export function MolecularWorkbench({ residue }: { residue: Residue | null }) {
  const [view, setView] = useState<View>("structure");
  const [openedDocking, setOpenedDocking] = useState(false);
  const structure = residue ? AMINO_ACID_STRUCTURES[residue.symbol] : undefined;

  return <section className={styles.panel} aria-label="分子工作台">
    <header className={styles.header}>
      <h2>分子工作台</h2>
      <Segmented<View> aria-label="分子工作台视图" value={view} options={[
        { label: "氨基酸结构", value: "structure" }, { label: "分子对接", value: "docking" },
      ]} onChange={(next) => { setView(next); if (next === "docking") setOpenedDocking(true); }} />
    </header>
    {view === "structure" && (residue && structure
      ? <div>
        <div className={styles.metadata}>
          <span><strong>L-{residue.name}</strong> <span>{residue.abbreviation} · {structure.formula}</span></span>
          <a href={`https://pubchem.ncbi.nlm.nih.gov/compound/${structure.cid}`} target="_blank" rel="noreferrer">PubChem3D 游离构象</a>
        </div>
        <MoleculeViewport structure={structure} label={`L-${residue.name}`} />
      </div>
      : <p className={styles.hint}>{residue ? "暂无这个氨基酸的三维数据。" : "终止密码子没有对应的氨基酸结构。"}</p>)}
    {openedDocking && <div hidden={view !== "docking"}>
      <Suspense fallback={<p className={styles.hint} role="status">正在读取对接示例…</p>}><DockingDemoPanel /></Suspense>
    </div>}
  </section>;
}
