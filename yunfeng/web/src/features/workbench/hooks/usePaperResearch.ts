/* 写作台从项目任务快照收纳文献与科研素材，继续使用已有文稿和素材存储。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { isTauri } from "@tauri-apps/api/core";
import { useMemo, useRef } from "react";
import type { TaskState } from "../../../services/taskService";
import { paperAssetAction } from "../services/paperAssets";
import { researchMaterialImage } from "../research-tools/researchMaterialImage";
import { agentReferences, paperMaterialPreference, paperMaterialSuggestions, referenceIdentity, RESEARCH_MATERIAL_MIME, samePaperProject, taskResearchMaterials } from "../research-tools/researchMaterials";
import type { usePaperWriting } from "./usePaperWriting";

type MaterialOutcome = "data" | "image" | false;
const materialKey = (id: string) => `科研素材 ${id}`;

export function usePaperResearch(tasks: readonly TaskState[], anchor: TaskState | undefined, paper: ReturnType<typeof usePaperWriting>, showingWriting: boolean) {
  const projectTasks = useMemo(() => samePaperProject(tasks, anchor), [tasks, anchor]);
  const materials = useMemo(() => projectTasks.flatMap(taskResearchMaterials), [projectTasks]);
  const references = useMemo(() => agentReferences(projectTasks, paper.workspace.references ?? []), [projectTasks, paper.workspace.references]);
  const latest = useRef(paper);
  latest.current = paper;
  const pending = useRef(new Set<string>());
  const recent = useRef(new Set<string>());
  const imageCaptions = useMemo(() => new Set(paper.materials.assets.filter((asset) => !asset.archived).map((asset) => asset.caption.split("\n").at(-1))), [paper.materials.assets]);
  const filed = useMemo(() => new Set((paper.workspace.dataFiles ?? []).map((file) => file.content.split("\n", 1)[0])), [paper.workspace.dataFiles]);
  const unneeded = useMemo(() => materials.filter(({ id }) => filed.has(materialKey(id)) || imageCaptions.has(materialKey(id))).map(({ id }) => id), [materials, filed, imageCaptions]);
  const preferred = showingWriting ? paperMaterialPreference(paper.value.body, paper.selection[0]) : "result";
  const suggestions = useMemo(() => showingWriting ? paperMaterialSuggestions(materials, preferred, unneeded).map((item) => ({
    ...item,
    thumbnail: item.visual ? researchMaterialImage(item.visual, item.title, true) : undefined,
  })) : [], [showingWriting, materials, preferred, unneeded]);

  function collectReference(id: string) {
    const entry = references.find((reference) => reference.id === id);
    const current = latest.current;
    if (!entry || !current.ready) return;
    current.updateReferences((items) => items.length >= 200 || items.some((item) => referenceIdentity(item.url, item.citation) === entry.id)
      ? items : [...items, { id: crypto.randomUUID(), ...entry.source }]);
  }

  async function addMaterial(id: string): Promise<MaterialOutcome> {
    const material = materials.find((item) => item.id === id);
    if (!material || !latest.current.ready || pending.current.has(id)) return false;
    const key = materialKey(id);
    const current = latest.current;
    if (current.workspace.dataFiles?.some((file) => file.content.startsWith(`${key}\n`))) return "data";
    if (recent.current.has(id) || current.materials.assets.some((asset) => !asset.archived && asset.caption.endsWith(`\n${key}`))) return "image";
    pending.current.add(id);
    try {
      if (material.visual && isTauri()) {
        const url = researchMaterialImage(material.visual, material.title);
        if (!url) throw new Error("无法生成科研图片");
        const bytes = Array.from(atob(url.split(",", 2)[1]), (character) => character.charCodeAt(0));
        const fileName = material.title.replace(/[\\/\u0000-\u001F]/g, " ").slice(0, 190);
        const imported = await paperAssetAction<{ id: string }>({ action: "import", name: `${fileName}.png`, bytes });
        await paperAssetAction({ action: "caption", id: imported.id, caption: `${material.title.slice(0, 200)}\n${key}` });
        recent.current.add(id);
        await latest.current.materials.refresh();
        return "image";
      }
      const files = latest.current.workspace.dataFiles ?? [];
      if (files.length >= 20) throw new Error("素材区最多收纳 20 份数据摘录");
      latest.current.updateWorkspace({ dataFiles: [...files, { id: crypto.randomUUID(), name: material.title.slice(0, 200), content: `${key}\n${material.content}` }] });
      return "data";
    } finally { pending.current.delete(id); }
  }

  function dropMaterial(transfer: DataTransfer): Promise<MaterialOutcome> {
    const id = transfer.getData(RESEARCH_MATERIAL_MIME);
    return addMaterial(id);
  }

  return { references, suggestions, collectReference, addMaterial, dropMaterial };
}
