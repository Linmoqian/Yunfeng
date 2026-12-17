// 验收依据只来自服务端的可核验条件与实测报告，不把作业成功当作目标达成。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import type { ResearchDecisionState, ResearchMetric } from "../../../services/taskService";

const labels = { met: "全部达标", partial: "部分达标", unmet: "未达标", unknown: "待核验", expired: "证据已过期" };

function metric(row: ResearchMetric & { actual?: number; gap?: number }) {
  if (row.actual === undefined) return "缺少实测值";
  const actual = "实测 " + Number(row.actual.toPrecision(8));
  if (row.gap === undefined) return actual;
  return actual + (row.gap ? "，差距 " + Number(row.gap.toPrecision(8)) : "，达标");
}

export function ResearchEvidence({ decision }: { decision?: ResearchDecisionState }) {
  const spec = decision?.acceptance;
  if (!spec) return null;
  const result = decision.assessment;
  const files = [
    ["输入", spec.input, result?.inputSha256], ["报告", spec.report, result?.reportSha256],
    ["还原", spec.output, result?.outputSha256], ["基线", spec.reduction?.baseline, result?.baselineSha256],
  ];
  return <section aria-label="独立验收">
    <strong>独立验收 · {labels[result?.status ?? "unknown"]}</strong>
    {result?.candidateId && <p>候选 {result.candidateId}</p>}
    {(result?.checks ?? spec.metrics).map((row, index) => <p key={index}>
      {row.key} {row.operator} {row.value} · {metric(row)}
    </p>)}
    {result?.reason && <p>{result.reason}</p>}
    {files.map(([kind, path, digest]) => path && <p key={kind}>{kind} · {path}
      {digest && <small> SHA-256 <code>{digest}</code></small>}
    </p>)}
  </section>;
}
