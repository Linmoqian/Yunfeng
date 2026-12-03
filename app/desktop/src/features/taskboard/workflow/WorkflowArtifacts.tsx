/* 浏览和下载实际生成的工作流产物。
 * Created on 2026-12-03
 * @author: https://github.com/Linmoqian
 */
import { Button, Select } from "antd";
import { Download, FileText } from "lucide-react";
import { useState } from "react";
import { WorkflowMarkdown } from "./WorkflowMarkdown";
import type { WorkflowArtifact } from "./runner";
import styles from "./WorkflowRunPanel.module.css";

function downloadArtifact({ filename, content }: WorkflowArtifact) {
  const url = URL.createObjectURL(new Blob([content], { type: "text/markdown;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function WorkflowArtifacts({ artifacts, waiting }: { artifacts: WorkflowArtifact[]; waiting: boolean }) {
  const [selectedId, select] = useState("");
  const selected = artifacts.find(({ id }) => id === selectedId) ?? artifacts[0];
  if (!selected) return <p className={styles.empty}>
    {waiting ? "汇总阶段完成后，报告会出现在这里。" : "本次没有生成可查看的报告。"}
  </p>;

  return <section className={styles.artifacts} aria-label="工作流产物预览">
    <div className={styles.artifactBar}>
      {artifacts.length > 1
        ? <Select aria-label="选择产物" value={selected.id} onChange={select} size="small"
          options={artifacts.map(({ id, title }) => ({ label: title, value: id }))} />
        : <span title={selected.filename}><FileText size={15} aria-hidden="true" />{selected.filename}</span>}
      <Button size="small" icon={<Download size={15} />} onClick={() => downloadArtifact(selected)}>
        下载 Markdown
      </Button>
    </div>
    <article className={styles.report} aria-label={selected.title}>
      <WorkflowMarkdown content={selected.content} />
    </article>
  </section>;
}
