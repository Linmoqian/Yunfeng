/* 科研消息的轻量分类呈现，展示原文，方法按需展开，授权步骤完整可见。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { useContext, useId, useState } from "react";
import { Button, Popconfirm } from "antd";
import { PaperWritingContext } from "../hooks/usePaperWriting";
import { MAX_PAPER_BYTES, paperByteLength } from "../paperWriting";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ChevronDown, FilePenLine, CircleCheck, ClipboardList, FlaskConical, Info, TriangleAlert } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { summarizeConclusion } from "../researchConclusion";
import { Capsule, Details } from "../../../components/common";
import styles from "./ResearchMessage.module.css";

const kinds = {
  实验结论: { label: "结论", icon: FlaskConical },
  研究完成: { label: "已完成", icon: CircleCheck },
  需要处理: { label: "需要处理", icon: TriangleAlert },
  计划: { label: "计划", icon: ClipboardList },
  方式: { label: "方式", icon: Info },
} as const;

export function ResearchMarkdown({ text, allowImages = true }: { text: string; allowImages?: boolean }) {
  return <ReactMarkdown remarkPlugins={[remarkGfm]} disallowedElements={allowImages ? [] : ["img"]} components={{ a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a> }}>{text}</ReactMarkdown>;
}

/** 只识别现有 Runtime 前缀，未识别正文继续按 Markdown 展示。 */
function methodParts(kind: string, body: string) {
  // 兼容旧反思中明确位于实测结果之前的执行描述，不推断或改写指标。
  const marker = kind === "实验结论" ? /实测结果：|脚本实测/.exec(body) : null;
  const prefix = marker ? body.slice(0, marker.index).trim() : "";
  const separateMethod = prefix && /写入|运行/.test(prefix) && !/风险|失败|限制|需|假设|未|待|错误|异常|不确定/.test(prefix);
  return { marker, prefix, separateMethod };
}

export function ResearchMessage({ text }: { text: string }) {
  if (/^# [^\n]+\n/.test(text) && /^## 参考文献\s*$/m.test(text)) return <ReviewDraft text={text} />;
  const match = /^(实验结论|研究完成|需要处理|计划|方式)：/.exec(text);
  if (!match) return <ResearchMarkdown text={text} />;
  const kind = match[1] as keyof typeof kinds;
  const { label, icon: Icon } = kinds[kind];
  const body = text.slice(match[0].length).trim();
  const { marker, prefix, separateMethod } = methodParts(kind, body);
  const summary = kind === "实验结论" ? summarizeConclusion(body) : null;
  const compact = Boolean(summary?.metrics.length);
  const verdict = summary?.metrics.some((metric) => metric.status === "failed") ? "failed" : summary?.metrics.some((metric) => metric.status === "passed") ? "passed" : undefined;
  const headline = verdict === "failed" ? "本轮结果需要处理" : verdict === "passed" ? (/基线阶段已[^。]*完成/.test(body) ? "基线已完成" : "本轮结果已核验") : "本轮实验结果";
  return <section className={styles.card} data-kind={kind} data-verdict={verdict} aria-label={label}>
    <div className={styles.heading}><Icon size={15} aria-hidden="true" /><span>{label}</span></div>
    {compact ? <>
      <p className={styles.headline}>{headline}</p>
      <div className={styles.metrics} aria-label="关键指标">{summary!.metrics.map((metric) => <Capsule key={metric.text} className={styles.metric} status={metric.status} tone={metric.status === "passed" ? "success" : metric.status === "failed" ? "danger" : "accent"}>{metric.text}</Capsule>)}</div>
      {summary!.notices.map((notice, index) => <div className={styles.notice} role="note" key={index}><ResearchMarkdown text={notice} /></div>)}
    </> : <div className={styles.body}><ResearchMarkdown text={separateMethod ? body.slice(marker!.index) : body} /></div>}
    {(compact || separateMethod) && <Details className={styles.method} label={compact ? "详细过程" : "方式"}><div className={styles.body}><ResearchMarkdown text={compact ? body : prefix} /></div></Details>}
  </section>;
}

type Step = { action: "write_file"; path: string; content: string } | { action: "run_command"; program: string; args: string[] }
  | { action: "read_horizon"; domain: "literature"; query: string; path: string }
  | { action: "update_component"; component: "research"; patch: { source: string } };
type Condition = { kind: "file_exists"; path: string } | { kind: "metric"; path: string; key: string; operator: string; value: number };

function parseApproval(message: string): { reason: string; steps: Step[]; condition: Condition } | null {
  const start = message.indexOf("\n\n{");
  if (start < 0) return null;
  try {
    const data = JSON.parse(message.slice(start + 2));
    if (!Array.isArray(data.steps) || !data.steps.every((s: Step) => s && (s.action === "write_file"
      ? typeof s.path === "string" && typeof s.content === "string"
      : s.action === "update_component" ? s.component === "research" && typeof s.patch?.source === "string"
      : s.action === "read_horizon" ? s.domain === "literature" && typeof s.query === "string" && typeof s.path === "string"
      : s.action === "run_command" && typeof s.program === "string" && Array.isArray(s.args) && s.args.every((arg) => typeof arg === "string")))) return null;
    const c = data.success_condition;
    if (!c || typeof c.path !== "string" || !(c.kind === "file_exists" || (c.kind === "metric" && typeof c.key === "string" && [">", ">=", "<", "<=", "=="].includes(c.operator) && typeof c.value === "number"))) return null;
    return { reason: message.slice(0, start), steps: data.steps, condition: c };
  } catch { return null; }
}

/** 授权计划不折叠副作用；无法识别时保留全部原文供核对。 */
export function ResearchApprovalPlan({ message }: { message: string }) {
  const plan = parseApproval(message);
  if (!plan) return <ResearchMessage text={`计划：${message}`} />;
  const c = plan.condition;
  return <section className={styles.card} aria-label="待确认计划">
    <div className={styles.heading}><ClipboardList size={15} aria-hidden="true" /><span>计划</span></div>
    <div className={styles.body}><ResearchMarkdown text={plan.reason} /></div>
    <ol className={styles.steps}>{plan.steps.map((step, index) => <li key={index}>{step.action === "write_file"
      ? <><span>写入 <code>{step.path}</code></span><pre>{step.content}</pre></>
      : step.action === "update_component" ? <><span>更新科研组件</span><pre>{JSON.stringify(step.patch, null, 2)}</pre></>
      : step.action === "read_horizon" ? <><span>文献检索 · Europe PMC / Crossref</span><p>{step.query}</p><span>保存来源至 <code>{step.path}</code></span></>
      : <><span>运行</span><pre>{[step.program, ...step.args.map((arg) => JSON.stringify(arg))].join(" ")}</pre></>}
    </li>)}</ol>
    <div className={styles.acceptance}><span>验收</span><code>{c.kind === "file_exists" ? `${c.path} 存在` : `${c.path} · ${c.key} ${c.operator} ${c.value}`}</code></div>
  </section>;
}

function ReviewDraft({ text }: { text: string }) {
  const paper = useContext(PaperWritingContext);
  if (!paper?.openWriting) return <ResearchMarkdown text={text} allowImages={false} />;
  const title = text.slice(2, text.indexOf("\n")).trim();
  const { body, name } = paper.workspace;
  const present = body.includes(text);
  const append = !present && Boolean(body.trim());
  const next = append ? body + "\n\n" + text : text;
  const oversized = paperByteLength(next) > MAX_PAPER_BYTES;
  const { openWriting, updateWorkspace } = paper;
  function open() {
    if (!present) updateWorkspace({ name: name || title.slice(0, 200), body: next });
    openWriting();
  }
  const action = <Button type="primary" disabled={!paper.ready || oversized}
    onClick={append ? undefined : open}>在论文文稿中打开</Button>;
  const count = text.split(/^## 参考文献/m)[0].replace(/^#+.*$/gm, "").match(/\p{Script=Han}/gu)?.length ?? 0;
  return <section className={styles.manuscript} aria-label="综述文稿">
    <div className={styles.cover}>
      <span aria-hidden className={styles.sheet}><FilePenLine size={24} strokeWidth={1.5} /></span>
      <div><h3>{title}</h3><p>正文 {count.toLocaleString("zh-CN")} 个汉字</p></div>
    </div>
    <div className={styles.actions}>
      {append ? <Popconfirm title="保留现有文稿，将综述追加到文末？" okText="追加" cancelText="取消" onConfirm={open}>{action}</Popconfirm> : action}
      <ReviewToggle text={text} />
    </div>
    {oversized && <p role="status">合并后超过 64 KiB，请先复制正文并另存。</p>}
  </section>;
}

function ReviewToggle({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const previewId = useId();
  const reduced = useReducedMotion();
  return <>
      <button type="button" aria-expanded={expanded} aria-controls={previewId} onClick={() => setExpanded(!expanded)}>
        {expanded ? "收起全文" : "查看全文与参考文献"}<ChevronDown size={14} aria-hidden />
      </button>
    <div className={styles.fullText} id={previewId}>
      <AnimatePresence initial={false}>
        {expanded && <motion.div className={styles.excerpt} initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }}
          transition={{ duration: reduced ? 0 : 0.22, ease: "easeOut" }}>
          <div className={styles.body}><ResearchMarkdown text={text} allowImages={false} /></div>
        </motion.div>}
      </AnimatePresence>
    </div>
  </>;
}
