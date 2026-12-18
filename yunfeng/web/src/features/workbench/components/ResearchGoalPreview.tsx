// 科研草稿只在本地核对，工程师确认后沿用会话创建入口。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { Collapse, Form, Input, InputNumber, Modal, Typography } from "antd";
import { useState } from "react";
import type { GoalBrief, ResearchOptions } from "../../../services/taskService";
import { AcceptanceFields } from "./AcceptanceFields";
import { ContinuationFields, continuationOptions } from "./ContinuationFields";
import { ProjectAgentPicker } from "./ProjectAgentPicker";
import styles from "./ResearchGoalPreview.module.css";

interface Draft extends Omit<ResearchOptions, "continuation"> {
  goal: string; continuation?: ResearchOptions["continuation"] | { mode: "off" };
}
export const briefLabels = {
  constraints: "限制条件", prohibited: "禁止事项", preferences: "偏好", invariants: "不可变条件", deliverables: "交付物",
};

function briefFields(raw?: GoalBrief): GoalBrief {
  const pairs = Object.entries(raw ?? {}).filter(([, value]) => value?.trim());
  if (pairs.reduce((size, [, value]) => size + value.trim().length, 0) > 1200) throw Error("补充要求合计不能超过 1200 字。");
  return Object.fromEntries(pairs.map(([key, value]) => [key, value.trim()]));
}
interface Props {
  draft: string;
  model?: string;
  busy: boolean;
  onClose: () => void;
  onConfirm: (message: string, options: ResearchOptions) => Promise<void>;
}

export function ResearchGoalPreview({ draft, model, busy, onClose, onConfirm }: Props) {
  const [form] = Form.useForm<Draft>();
  const [error, setError] = useState("");
  async function submit(values: Draft) {
    setError("");
    try {
      const acceptance = values.acceptance && { ...values.acceptance, output: values.acceptance.output?.trim() || undefined };
      await onConfirm(values.goal.trim(), {
        cwd: values.cwd?.trim() || undefined, decisionBudget: values.decisionBudget, agentId: values.agentId,
        brief: briefFields(values.brief), acceptance, ...continuationOptions(values.continuation, acceptance?.report),
      });
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "创建失败，请核对目标和项目目录。");
    }
  }
  return <Modal open title="核对研究目标" okText="确认并开始" cancelText="返回修改" classNames={{ body: styles.body }}
    onCancel={onClose} onOk={() => form.submit()} confirmLoading={busy}
    cancelButtonProps={{ disabled: busy }} closable={!busy} keyboard={!busy} mask={{ closable: false }}>
    <Form form={form} layout="vertical" disabled={busy} initialValues={{ goal: draft, decisionBudget: 10 }} onFinish={submit}>
      <Form.Item label="研究目标" name="goal" rules={[{ required: true, whitespace: true, message: "请填写研究目标" }]}>
        <Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} maxLength={10000} />
      </Form.Item>
      <Collapse size="small" ghost items={[{ key: "brief", label: "补充要求", children: <>
        {Object.entries(briefLabels).map(([key, label]) => <Form.Item key={key} label={label} name={["brief", key]}>
          <Input maxLength={500} />
        </Form.Item>)}
        <Typography.Paragraph type="secondary">合计最多 1200 字，执行权限由服务端独立核对。</Typography.Paragraph>
      </> }]} />
      <Form.Item label="项目目录" name="cwd">
        <Input placeholder="留空使用服务端工作目录" />
      </Form.Item>
      <ProjectAgentPicker />
      <Form.Item label="决策预算" name="decisionBudget" extra="相对成本，最多 20 轮。实际模型用量另计。"
        rules={[{ required: true, type: "number", min: 0.000001, max: 1000, message: "请输入大于 0 且不超过 1000 的预算" }]}>
        <InputNumber max={1000} />
      </Form.Item>
      <Typography.Paragraph>数据使用 · {model || "项目默认模型"} 可接收目标与任务所需的项目内容。默认仅允许在 .lin/experiments 内写入，超出范围需授权。</Typography.Paragraph>
      <AcceptanceFields />
      <Collapse size="small" ghost items={[{ key: "after", label: "达标后", children: <ContinuationFields /> }]} />
      {error && <Typography.Text type="danger" role="alert">{error}</Typography.Text>}
    </Form>
  </Modal>;
}
