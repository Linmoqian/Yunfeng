// 让工程师逐项修改并确认验收草案，保留确认时的任务版本。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { Button, Form, Input, InputNumber, Radio, Select } from "antd";
import { useState } from "react";
import { postRuntime } from "../../../services/runtimeService";
import type { ResearchCondition, TaskState } from "../../../services/taskService";
import { briefLabels } from "./ResearchGoalPreview";

const required = [{ required: true, whitespace: true, message: "请填写此项" }];
const operators = [">", ">=", "<", "<=", "=="].map(value => ({ value, label: value }));

export function pendingGoal(task: TaskState) {
  return task.autonomy?.decision?.mission.review === "pending"
    && task.autonomy.phase === "PAUSED" && task.status === "waiting_input";
}

function MetricEditor() {
  return <>
    <Form.Item name="key" label="指标" rules={required}><Input maxLength={200} /></Form.Item>
    <Form.Item name="operator" label="条件">
      <Select options={operators} getPopupContainer={element => element.parentElement!} />
    </Form.Item>
    <Form.Item name="value" label="阈值" rules={[{ required: true, message: "请填写阈值" }]}>
      <InputNumber />
    </Form.Item>
  </>;
}

export function GoalReview({ task, offline }: { task: TaskState; offline?: boolean }) {
  const mission = task.autonomy!.decision!.mission;
  const [form] = Form.useForm<ResearchCondition>();
  const metric = Form.useWatch("kind", form) === "metric";
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState("");
  async function confirm(values: ResearchCondition) {
    const condition = values.kind === "metric" ? values : { kind: values.kind, path: values.path };
    setError(""); setBusy(true);
    try {
      await postRuntime("goals", { action: "confirm", taskId: task.id, expectedVersion: task.runtime!.version, condition });
      setSubmitted(true);
    } catch (e) { setError(e instanceof Error ? e.message : "提交失败，请核对任务状态"); }
    finally { setBusy(false); }
  }
  return <>
    <p>目标 · {mission.objective}</p>
    {Object.entries(mission.brief ?? {}).map(([field, value]) =>
      <p key={field}>{briefLabels[field as keyof typeof briefLabels]} · {value}</p>)}
    {mission.proposedCondition && <p>模型草案，可修改后确认。</p>}
    <Form form={form} size="small" layout="vertical" onFinish={confirm} disabled={offline || busy || submitted}
      initialValues={{ kind: "file_exists", operator: ">=", ...mission.proposedCondition }}>
      <Form.Item name="kind">
        <Radio.Group aria-label="验收方式" options={[{ value: "file_exists", label: "文件存在" }, { value: "metric", label: "数值指标" }]} />
      </Form.Item>
      <Form.Item name="path" label="项目内文件" rules={required}><Input maxLength={500} /></Form.Item>
      {metric && <MetricEditor />}
      {submitted ? <p role="status">已提交，等待任务更新</p>
        : <Button type="primary" loading={busy} onClick={() => form.submit()}>确认条件并继续</Button>}
    </Form>
    {error && <p role="alert">{error}</p>}
  </>;
}
