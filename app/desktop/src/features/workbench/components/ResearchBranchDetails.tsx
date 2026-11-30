/* 研究关系图谱节点的工作台详情，从当前任务快照读取节点与作业报告。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { Button } from "antd";
import { X } from "lucide-react";
import { Capsule, Details, type CapsuleProps } from "../../../components/common";
import type { TaskState } from "../../../services/taskService";
import { researchNodeText } from "../researchGraph";
import { researchNodeEvidence } from "../researchNodeInfo";
import { ResearchMarkdown } from "./ResearchMessage";
import styles from "./ResearchBranchDetails.module.css";

type StateLabel = Pick<CapsuleProps, "status" | "tone"> & { label: string };
type ResearchBranchDetailsProps = {
  task: TaskState;
  nodeId: string;
  onClear: () => void;
  branch?: StateLabel;
  acceptance?: StateLabel;
};

const KINDS = { mission: "研究目标", group: "目标分组", explore: "探索", execute: "实验" } as const;
const number = new Intl.NumberFormat("zh-CN", { maximumSignificantDigits: 21 });

export function ResearchBranchDetails({ task, nodeId, onClear, branch, acceptance }: ResearchBranchDetailsProps) {
  const decision = task.autonomy?.decision;
  if (!decision) return null;
  const node = decision.nodes.find((item) => item.id === nodeId);
  const target = nodeId === "mission" ? decision.mission : node;
  if (!target) return null;
  const kind = node?.kind ?? "mission";
  const title = researchNodeText({ ...target, kind }).title;
  const description = target.presentation?.summary;
  const parent = node?.parent === "mission"
    ? researchNodeText({ ...decision.mission, kind: "mission" }).title
    : decision.nodes.find((item) => item.id === node?.parent)?.presentation?.title ?? node?.parent;
  const jobId = node?.jobId;
  const { report, result } = node && node.kind !== "group" ? researchNodeEvidence(task, node) : {};
  const view = report?.state;
  const progress = view?.progress;
  const metrics = view?.metrics ?? [];
  const evaluation = result?.evaluation;
  const conclusion = view?.conclusion?.summary ?? node?.reflection;
  const recordTitle = evaluation ? "验收证据" : "作业记录";
  return <section className={styles.details} aria-label="研究分支详情">
    <header className={styles.heading}>
      <div>
        <p className={styles.kind}>{KINDS[kind]}</p>
        <h2>{title}</h2>
      </div>
      <Button type="text" size="small" className={styles.clear} aria-label="清除节点选择"
        title="清除节点选择" icon={<X size={15} aria-hidden="true" />} onClick={onClear} />
    </header>
    {(branch || acceptance) && <div className={styles.states}>
      {branch && <Capsule animateOnMount={false} tone={branch.tone} status={branch.status} value={branch.label}>{branch.label}</Capsule>}
      {acceptance && <Capsule animateOnMount={false} tone={acceptance.tone} status={acceptance.status} value={acceptance.label}>{acceptance.label}</Capsule>}
    </div>}
    {description && description !== target.objective && <p className={styles.summary}>{description}</p>}
    {(target.objective || parent || progress) && <dl className={styles.rows}>
      {target.objective && <div><dt>目标</dt><dd>{target.objective}</dd></div>}
      {parent && <div><dt>上级节点</dt><dd>{parent}</dd></div>}
      {progress && <div><dt>{progress.label}</dt><dd>{number.format(progress.current)}{progress.total === undefined ? "" : ` / ${number.format(progress.total)}`}{progress.unit ? ` ${progress.unit}` : ""}</dd></div>}
    </dl>}
    {metrics.length > 0 && <section className={styles.section} aria-label="实验指标">
      <h3>实验指标</h3>
      <dl className={styles.rows}>{metrics.map((metric, index) => <div key={`${metric.label}-${index}`}>
        <dt>{metric.label}</dt><dd className={styles.metric}>{number.format(metric.value)}{metric.unit ? ` ${metric.unit}` : ""}</dd>
      </div>)}</dl>
    </section>}
    {conclusion && <section className={styles.section} aria-label="结论">
      <h3>结论</h3><p className={styles.summary}>{conclusion}</p>
      {view?.conclusion?.details && <Details label="结论详情"><ResearchMarkdown text={view.conclusion.details} allowImages={false} /></Details>}
    </section>}
    {(evaluation || view?.source || jobId) && <section className={styles.section} aria-label={recordTitle}>
      <h3>{recordTitle}</h3>
      <dl className={styles.rows}>
        {evaluation?.reason && <div><dt>验收依据</dt><dd>{evaluation.reason}</dd></div>}
        {evaluation?.actual !== undefined && <div><dt>实测值</dt><dd><code>{typeof evaluation.actual === "string" ? evaluation.actual : JSON.stringify(evaluation.actual)}</code></dd></div>}
        {view?.source && <div><dt>报告来源</dt><dd><code>{view.source}</code></dd></div>}
        {jobId && <div><dt>作业 ID</dt><dd><code>{jobId}</code></dd></div>}
      </dl>
    </section>}
  </section>;
}
