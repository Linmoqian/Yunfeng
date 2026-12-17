/* 用紧凑卡片浏览、插入图片，并在原图查看器中维护图注。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { Button, Dropdown, Input, Modal, Tooltip } from "antd";
import { Ellipsis, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { usePaperContext } from "../hooks/usePaperWriting";
import { assetMarkdown, type PaperAsset } from "../services/paperAssets";
import { MAX_PAPER_BYTES, paperByteLength } from "../paperWriting";
import { PaperAssetImage } from "./PaperAssetImage";
import styles from "./PaperWriting.module.css";

export function PaperFigure({ asset }: { asset: PaperAsset }) {
  const paper = usePaperContext();
  const origin = asset.caption.match(/\n科研素材 [^\r\n]+$/)?.[0] ?? "";
  const savedCaption = origin ? asset.caption.slice(0, -origin.length) : asset.caption;
  const [caption, setCaption] = useState(savedCaption);
  const [viewing, setViewing] = useState(false);
  useEffect(() => setCaption(savedCaption), [savedCaption]);

  const src = `paper-asset:${asset.id}`;
  const size = `${asset.width} × ${asset.height} · ${Math.ceil(asset.size / 1024)} KiB`;
  const insertion = assetMarkdown({ ...asset, caption });
  const [start, end] = paper.selection;
  const next = paper.value.body.slice(0, start) + insertion + paper.value.body.slice(end);
  const cited = [paper.workspace.body, paper.workspace.analysis?.body, paper.workspace.design?.body, paper.workspace.literature?.body].some((body) => body?.includes(src));
  const canInsert = paper.ready && !asset.archived && paperByteLength(next) <= MAX_PAPER_BYTES;

  return <article className={styles.materialCard}>
    <button type="button" className={styles.figurePreview} aria-label={`查看原图：${asset.name}`} onClick={() => setViewing(true)}>
      <span className={styles.materialThumb}><PaperAssetImage src={src} thumbnail /></span>
      <span className={styles.materialCopy}>
        <strong title={asset.name}>{asset.name}</strong><small>{savedCaption || size}</small>
      </span>
    </button>
    <Tooltip title="插入正文"><Button type="text" size="small" aria-label={`插入图片：${asset.name}`} icon={<Plus size={16} />} disabled={!canInsert} onClick={() => paper.insert(insertion)} /></Tooltip>
    <Dropdown trigger={["click"]} menu={{ items: [
      { key: "open", label: "查看原图与图注", onClick: () => setViewing(true) },
      { key: "archive", label: asset.archived ? "恢复素材" : "移出素材", disabled: paper.materials.busy || (!asset.archived && cited), onClick: () => {
        void paper.materials.act({ action: asset.archived ? "restore" : "archive", id: asset.id });
      } },
    ] }}><Button type="text" size="small" aria-label={`图片操作：${asset.name}`} icon={<Ellipsis size={16} />} /></Dropdown>
    <Modal title={asset.name} open={viewing} footer={null} onCancel={() => setViewing(false)} destroyOnHidden width={720}>
      <div className={styles.figureViewer}><PaperAssetImage src={src} alt={savedCaption || asset.name} /></div>
      <div className={styles.figureMeta}>
        <small>{size}</small>
        <label className={styles.figureCaption}>图注<Input aria-label={`图注：${asset.name}`} value={caption} maxLength={Math.max(0, 500 - origin.length)} onChange={(event) => setCaption(event.target.value)} /></label>
        <Button size="small" disabled={paper.materials.busy || caption === savedCaption} onClick={() => { void paper.materials.act({ action: "caption", id: asset.id, caption: caption + origin }); }}>保存图注</Button>
      </div>
    </Modal>
  </article>;
}
