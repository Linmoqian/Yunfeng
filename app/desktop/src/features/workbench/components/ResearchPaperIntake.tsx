/* 科研任务中可将已有结果收纳到论文，拖拽传递检索 ID。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { Button } from "antd";
import { GripVertical, Plus } from "lucide-react";
import { createContext, useContext, useMemo, useState } from "react";
import type { TaskState } from "../../../services/taskService";
import { RESEARCH_MATERIAL_MIME, taskResearchMaterials } from "../research-tools/researchMaterials";
import styles from "./ResearchRuntimeCard.module.css";

export const ResearchPaperIntakeContext = createContext<((id: string) => Promise<"data" | "image" | false>) | null>(null);

export function ResearchPaperIntake({ task }: { task: TaskState }) {
  const collect = useContext(ResearchPaperIntakeContext);
  const materials = useMemo(() => {
    const kinds = new Set<string>();
    return taskResearchMaterials(task).filter(({ kind }) => {
      if (kinds.has(kind)) return false;
      kinds.add(kind);
      return true;
    });
  }, [task]);
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  if (!collect || !materials.length) return null;
  const addMaterial = collect;

  async function add(id: string) {
    if (pending) return;
    setPending(id);
    try { setNotice(await addMaterial(id) ? "已收纳到论文素材" : "该素材暂时无法收纳，请核对论文所属项目"); }
    catch (error) { setNotice(error instanceof Error ? error.message : "收纳素材失败"); }
    finally { setPending(null); }
  }

  const labels = { result: "实验结果", figure: "指标图", architecture: "科研目标关系图" };
  return <details className={styles.intake}>
    <summary>论文素材</summary>
    <div className={styles.intakeRows}>
      {materials.map((item) => <div key={item.id} className={styles.intakeRow} draggable
        title="拖到右侧论文文稿入口或论文标签" onDragStart={(event) => {
          event.dataTransfer.effectAllowed = "copy";
          event.dataTransfer.setData(RESEARCH_MATERIAL_MIME, item.id);
        }}>
        <GripVertical size={14} aria-hidden="true" /><span>{labels[item.kind]}</span>
        <Button type="text" size="small" icon={<Plus size={14} />} aria-label={`收纳${labels[item.kind]}到论文`} loading={pending === item.id} disabled={Boolean(pending)} onClick={() => { void add(item.id); }} />
      </div>)}
    </div>
    {notice && <span role="status">{notice}</span>}
  </details>;
}
