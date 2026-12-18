// 达标后的权限和后续额度仅在工程师主动选择并核对期限后生效。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { Form, Input, InputNumber, Radio, Typography } from "antd";
import type { ResearchContinuation, ResearchOptions } from "../../../services/taskService";
import styles from "./ResearchGoalPreview.module.css";

const limits = [
  ["maxCycles", "单次轮数", 4], ["decisionBudget", "单次决策预算", 1],
  ["requests", "单次请求数", 6], ["experiments", "单次实验数", 2],
] as const;

type Mode = ResearchContinuation["mode"];
const labels = { suggest: "仅提建议", explore: "持续探索", maintain: "维持目标" };
const scope = "授予 L4，允许读取、处理、发送给模型和保存任务所需数据。";
const descriptions = {
  suggest: "达标后仅生成候选，需单独确认后才能执行。",
  explore: scope + "达标后可在以下范围内自动创建独立任务。",
  maintain: scope + "按原验收条件检测偏差，必要时在验收报告所在目录启动独立维护任务。",
};

export function continuationOptions(raw?: ResearchContinuation | { mode: "off" }, report?: string): ResearchOptions {
  if (!raw || raw.mode === "off") return {};
  if (!(Date.parse(raw.expiresAt) > Date.now())) throw Error("请选择未来的到期时间");
  if (raw.mode === "maintain" && !report?.replaceAll("\\", "/").startsWith(".lin/experiments/")) {
    throw Error("维持目标需要指定验收条件，报告需在 .lin/experiments 目录内。");
  }
  const { mode, perRun, maxRuns } = raw;
  const continuation: ResearchContinuation = { mode, perRun, maxRuns, expiresAt: new Date(raw.expiresAt).toISOString() };
  if (mode !== "maintain") continuation.directory = raw.directory?.trim();
  if (mode !== "suggest") return { continuation, authority: { level: "L4", uses: ["read", "process", "model", "persist"] } };
  return { continuation };
}

function TotalLimits() {
  const item: ResearchContinuation = Form.useWatch(["continuation"]);
  const count = item?.maxRuns;
  const run = item?.perRun;
  if (!count || !run?.requests || !run.experiments || !run.maxCycles || !run.decisionBudget) return null;
  const cost = Number((run.decisionBudget * count).toFixed(6));
  return <Typography.Paragraph>最多 {count} 次，共至多 {count * run.requests} 次请求、{count * run.experiments} 次实验、
    {count * run.maxCycles} 轮，累计决策预算 {cost}。</Typography.Paragraph>;
}

function Limits() {
  return <div className={styles.limits}>
    <Form.Item label="最多次数" name={["continuation", "maxRuns"]} initialValue={1}
      rules={[{ required: true, type: "integer", min: 1, max: 100, message: "请输入 1 至 100 的整数" }]}>
      <InputNumber min={1} max={100} precision={0} />
    </Form.Item>
    {limits.map(([field, label, initial]) =>
      <Form.Item key={field} label={label} name={["continuation", "perRun", field]} initialValue={initial}
        rules={[{ required: true, type: "number", min: 0.000001, max: 1000, message: "请输入大于 0 且不超过 1000 的额度" }]}>
        <InputNumber max={1000} precision={field === "decisionBudget" ? 6 : 0} />
      </Form.Item>)}
  </div>;
}

export function ContinuationFields() {
  const mode: Mode | "off" = Form.useWatch(["continuation", "mode"]) ?? "off";
  const acceptance = Form.useWatch("acceptance");
  const options = (Object.keys(labels) as Mode[]).map(value => ({
    value, label: labels[value], disabled: value === "maintain" && !acceptance,
  }));
  return <>
    <Form.Item name={["continuation", "mode"]} initialValue="off" extra="维持目标需要指定验收条件，报告须在 .lin/experiments 目录内。">
      <Radio.Group aria-label="达标后" options={[{ value: "off", label: "不继续" }, ...options]} />
    </Form.Item>
    {mode !== "off" && <>
      <Typography.Paragraph>{descriptions[mode]}</Typography.Paragraph>
      {mode !== "maintain" && <Form.Item label="后续目录" name={["continuation", "directory"]} initialValue=".lin/experiments/next"
        rules={[{ required: true, whitespace: true, message: "请输入授权目录内的子目录" }]}><Input maxLength={280} /></Form.Item>}
      <Form.Item label="授权到期" name={["continuation", "expiresAt"]} extra="按本机时间"
        rules={[{ required: true, message: "请选择未来的到期时间" }]}><Input type="datetime-local" /></Form.Item>
      <Limits />
      {mode !== "suggest" && <TotalLimits />}
    </>}
  </>;
}
