// 团队派工沿用会话入口，仅读取公开交接事实。成员操作与材料仍由团队节点核验。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { Button } from "antd";
import { ChevronDown } from "lucide-react";
import { useState } from "react";
import type { TeamAssignment, TeamIssue } from "../../../services/taskService";
import styles from "./ResearchRuntimeCard.module.css";

const steps = {
  pending: "指派意向 · 等待核验", proposed: "等待本人接单", negotiating: "协商中", rejected: "已拒绝",
  accepted: "正式派工 · 已接单", executed: "正式派工 · 已执行", delivered: "正式派工 · 已交付",
  disputed: "正式派工 · 复核有争议", approved: "正式派工 · 复核通过", completed: "正式派工 · 已接收", cancelled: "指派已撤销",
};
const actions: Record<string, string> = {
  propose: "提出指派", accept: "接单", negotiate: "协商", reject: "拒绝", confirm: "确认条件",
  handoff: "办理交接", execute: "执行", deliver: "交付", review: "复核", receive: "接收", cancel: "取消",
  openIssue: "发起议题", conclude: "结束议题", escalate: "提请处理", comment: "补充意见",
};

function Issue({ issue }: { issue: TeamIssue }) {
  const raised = issue.escalation;
  return <>
    <p>{issue.kind === "meeting" ? "会议记录" : "争议记录"} · {issue.id}</p>
    {issue.supersededBy && <p>交接回执 · {issue.supersededBy}</p>}
    {raised && <p>{raised.by} 提请 {raised.to} 处理 <small>{raised.at}</small></p>}
    {issue.responsibleId && <p>议题负责人 · {issue.responsibleId}</p>}
  </>;
}

function TeamHistory({ order }: { order: TeamAssignment }) {
  return <section className={styles.node} aria-label="委派与交接">
    <p>指派 · {order.assignmentId}</p>
    {order.ancestry?.map(parent => <p key={parent.taskId}>上级任务 · {parent.taskId} · 第 {parent.generation} 代</p>)}
    <p>原受派人 · {order.memberId}</p>
    {order.execution && <p>当前负责人 · {order.execution.ownerId} · 第 {order.execution.generation} 代</p>}
    {order.proposal?.reviewerId && <p>复核人 · {order.proposal.reviewerId}</p>}
    {order.previousIssues?.map(issue => <Issue key={issue.id} issue={issue} />)}
    {order.issue && <Issue issue={order.issue} />}
    {order.receipts?.map(row => <p key={row.id}>{actions[row.action] ?? "记录"} · {row.memberId}
      {row.late && " · 迟到回执"} <small>{row.at} · {row.id}</small>
    </p>)}
  </section>;
}

export function TeamAssignmentView({ order, title, offline }: { order: TeamAssignment; title: string; offline: boolean }) {
  const [open, setOpen] = useState(false);
  return <section className="focus-panel focus-panel--inline" aria-label="团队指派">
    <div className="conversation-section">
      <article className={styles.activity}>
        <div className={styles.activityHeading}>
          <strong role="status">{steps[order.status]}</strong>
          <Button type="text" size="small" aria-expanded={open} aria-label="团队派工详情" onClick={() => setOpen(!open)}
            icon={<ChevronDown size={15} />}>派工详情</Button>
        </div>
        <p>{title}</p>
        <small>{offline ? "连接核对中，仅保留已读取的记录。" : "查看材料、接单和交付需由团队节点核验本人身份。"}</small>
        {open && <TeamHistory order={order} />}
      </article>
    </div>
  </section>;
}
