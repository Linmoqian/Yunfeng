// 等待服务确认，断线期间保留审批内容并禁止提交。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { useState } from "react";
import { BadgeCheck, ListChecks, PencilLine } from "lucide-react";
import type { ApprovalCard as ApprovalCardData } from "@/lib/approvals";
import { Button } from "./ui/button";

interface ApprovalCardProps {
  disabled?: boolean;
  approval: ApprovalCardData;
  onResolve: (requestId: string, decision: "approve" | "reject", value?: string) => void;
}

const kinds = {
  select: { icon: ListChecks, label: "请选择" },
  input: { icon: PencilLine, label: "需要填写" },
  confirm: { icon: BadgeCheck, label: "需要确认" },
};

function ApprovalHeading({ approval }: { approval: ApprovalCardData }) {
  const { icon: Icon, label } = kinds[approval.kind] ?? kinds.confirm;
  return <>
    <div className="approval-kind">
      <Icon size={13} />
      {label}
      {approval.safeLabel && <span className="approval-safe-label">{approval.safeLabel}</span>}
    </div>
    <strong>{approval.title}</strong>
    {approval.impact && <span className="approval-impact">{approval.impact}</span>}
    <p>{approval.message}</p>
  </>;
}

/** 单张审批卡：按 kind 渲染同意/拒绝、选项或文本输入。 */
export function ApprovalCard({ approval, onResolve, disabled = false }: ApprovalCardProps) {
  const [value, setValue] = useState(approval.defaultValue ?? "");
  const [pending, setSubmitting] = useState(false);
  const submitting = pending || disabled;

  const resolve = (decision: "approve" | "reject", nextValue?: string) => {
    setSubmitting(true);
    onResolve(approval.requestId, decision, nextValue);
  };

  // select 有选项时点选项即完成审批；选项缺失时退化为普通同意/拒绝。
  const options = approval.kind === "select" ? approval.options ?? [] : [];
  const hasOptions = options.length > 0;

  return (
    <div className="approval-card">
      <ApprovalHeading approval={approval} />

      {hasOptions && (
        <div className="approval-options">
          {options.map((option) => (
            <button
              key={option}
              type="button"
              className="approval-option"
              disabled={submitting}
              onClick={() => resolve("approve", option)}
            >
              {option}
            </button>
          ))}
        </div>
      )}

      {approval.kind === "input" && (
        <input
          className="approval-input"
          value={value}
          placeholder="输入后提交给 Agent"
          disabled={submitting}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && value.trim() !== "") resolve("approve", value.trim());
          }}
        />
      )}

      <div className="approval-actions">
        {approval.kind === "input" ? (
          <Button size="sm" disabled={submitting || value.trim() === ""} onClick={() => resolve("approve", value.trim())}>
            提交
          </Button>
        ) : (
          <Button size="sm" disabled={submitting || hasOptions} onClick={() => resolve("approve")}>
            同意
          </Button>
        )}
        <Button size="sm" variant="outline" disabled={submitting} onClick={() => resolve("reject")}>
          拒绝
        </Button>
      </div>
    </div>
  );
}
