/* 论文素材区接收已登记的科研产物，并展示图片和数据摘录。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { Button, Dropdown, Modal, Segmented, Tooltip } from "antd";
import { ChartNoAxesCombined, Ellipsis, ImagePlus, Network, Plus, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { usePaperContext } from "../hooks/usePaperWriting";
import { usePaperDrop } from "../hooks/usePaperDrop";
import { DataMaterials, ReferenceNotes } from "../research-tools/DataMaterials";
import { RESEARCH_MATERIAL_MIME, type ResearchMaterialCandidate } from "../research-tools/researchMaterials";
import { researchMaterialImage } from "../research-tools/researchMaterialImage";
import { PaperFigure } from "./PaperFigure";
import styles from "./PaperWriting.module.css";

type Props = {
  researchMaterials?: readonly ResearchMaterialCandidate[];
  onResearchDrop?: (transfer: DataTransfer) => Promise<"data" | "image" | false>;
  onAddResearchMaterial?: (id: string) => Promise<"data" | "image" | false>;
};
const kindLabels = { result: "实验结果", figure: "图表", architecture: "架构图" } as const;
const kindIcons = { result: ChartNoAxesCombined, figure: ImagePlus, architecture: Network } as const;
const IMAGE_TYPES = "image/png,image/jpeg,image/webp";

export function PaperMaterials({ researchMaterials = [], onResearchDrop, onAddResearchMaterial }: Props) {
  const paper = usePaperContext();
  const { materials } = paper;
  const input = useRef<HTMLInputElement>(null);
  const [archived, setArchived] = useState(false);
  const [openTab, setTab] = useState<string>();
  const tab = openTab ?? (paper.workspace.dataFiles?.length ? "数据" : "图片");
  const [importing, setImporting] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [dropError, setDropError] = useState("");
  const [picture, setPicture] = useState<{ title: string; url: string } | null>(null);

  function showPicture(item: ResearchMaterialCandidate) {
    if (!item.visual) return;
    const url = researchMaterialImage(item.visual, item.title);
    if (url) setPicture({ title: item.title, url });
  }

  async function importImages(files: File[]) {
    if (importing || materials.busy || files.length === 0) return;
    setTab("图片"); setImporting(true);
    try { for (const file of files) await materials.importFile(file); }
    catch (reason) { setDropError(reason instanceof Error ? reason.message : "读取图片失败"); }
    finally { setImporting(false); }
  }

  async function collect(id: string) {
    if (pending) return;
    setPending(id); setDropError("");
    try {
      const result = await onAddResearchMaterial?.(id);
      if (result) setTab(result === "image" ? "图片" : "数据");
      else setDropError("该科研素材暂时无法收纳。");
    }
    catch (reason) { setDropError(reason instanceof Error ? reason.message : "收纳科研素材失败"); }
    finally { setPending(null); }
  }

  async function receive(transfer: DataTransfer) {
    setDropError("");
    if (transfer.types.includes(RESEARCH_MATERIAL_MIME) && onResearchDrop) {
      try {
        const result = await onResearchDrop(transfer);
        if (result) setTab(result === "image" ? "图片" : "数据");
        else setDropError("该科研素材暂时无法收纳。");
      }
      catch (reason) { setDropError(reason instanceof Error ? reason.message : "收纳科研素材失败"); }
      return;
    }
    const files = Array.from(transfer.files);
    const images = files.filter((file) => IMAGE_TYPES.split(",").includes(file.type) || /\.(png|jpe?g|webp)$/i.test(file.name));
    if (images.length < files.length) setDropError("图片区支持 PNG、JPEG 和 WebP。文本摘录可在数据页添加。");
    await importImages(images);
  }

  const drop = usePaperDrop(
    (transfer) => (Boolean(onResearchDrop) && transfer.types.includes(RESEARCH_MATERIAL_MIME)) || transfer.types.includes("Files"),
    (transfer) => { void receive(transfer); },
  );
  const images = materials.assets.filter((asset) => asset.mime.startsWith("image/") && (archived || !asset.archived));
  if (paper.active !== "writing") return <aside className={styles.sidebar}>{paper.active === "literature" && <ReferenceNotes />}<DataMaterials /></aside>;
  return <aside className={`${styles.sidebar} ${styles.materials}`} aria-label="论文素材" {...drop}>
    <div className={styles.materialToolbar}>
      <Segmented size="small" aria-label="论文资料类型" options={["图片", "数据", "引用"]} value={tab} onChange={setTab} />
      {tab === "图片" && <Dropdown trigger={["click"]} menu={{ items: [
        { key: "archived", type: "item", label: archived ? "隐藏已移出的素材" : "显示已移出的素材", onClick: () => setArchived(!archived) },
      ] }}><Button type="text" size="small" aria-label="素材显示选项" icon={<Ellipsis size={16} />} /></Dropdown>}
    </div>
    <button type="button" className={styles.materialDrop} disabled={importing || materials.busy} onClick={() => input.current?.click()}>
      <Upload size={15} aria-hidden="true" /><span>{importing ? "正在导入图片" : "拖入科研素材或选择图片"}</span>
    </button>
    <input ref={input} hidden type="file" multiple accept={IMAGE_TYPES} aria-label="添加论文图片" onChange={(event) => { const files = Array.from(event.target.files ?? []); event.target.value = ""; void importImages(files); }} />
    {dropError && <p role="alert">{dropError}</p>}
    {tab === "数据" ? <DataMaterials /> : tab === "引用" ? <ReferenceNotes /> :
      images.map((asset) => <PaperFigure asset={asset} key={asset.id} />)}
    {researchMaterials.length > 0 && <section className={styles.materialSuggestions} aria-label="科研素材建议">
      <h3>科研素材建议</h3>
      {researchMaterials.slice(0, 3).map((item) => {
        const Icon = kindIcons[item.kind];
        return <article key={item.id} className={styles.materialCard}>
          {item.thumbnail ? <button className={styles.figurePreview} type="button" aria-label={`查看图片：${item.title}`} onClick={() => showPicture(item)}>
            <span className={styles.materialThumb}><img src={item.thumbnail} alt="" loading="lazy" /></span>
            <span className={styles.materialCopy}><strong title={item.title}>{item.title}</strong><small>{kindLabels[item.kind]} · {item.detail}</small></span>
          </button> : <>
            <span className={styles.materialThumb}><Icon size={19} aria-hidden="true" /></span>
            <div className={styles.materialCopy}><strong title={item.title}>{item.title}</strong><small>{kindLabels[item.kind]} · {item.detail}</small></div>
          </>}
          <Tooltip title="收纳素材"><Button type="text" size="small" loading={pending === item.id} disabled={Boolean(pending) || !onAddResearchMaterial} aria-label={`收纳素材：${item.title}`} icon={<Plus size={16} />} onClick={() => { void collect(item.id); }} /></Tooltip>
        </article>;
      })}
    </section>}
    <Modal title={picture?.title} open={Boolean(picture)} footer={null} onCancel={() => setPicture(null)} destroyOnHidden width={720}>
      {picture && <div className={styles.figureViewer}><img src={picture.url} alt={picture.title} /></div>}
    </Modal>
    {materials.error && <p role="alert">{materials.error}<Button size="small" onClick={() => { void materials.refresh(); }}>刷新</Button></p>}
  </aside>;
}
