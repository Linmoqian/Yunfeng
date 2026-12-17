// 逐项指定同一候选报告需要满足的指标，按需增加还原文件和基线。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { Button, Checkbox, Form, Input, InputNumber, Select, Typography } from "antd";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import styles from "./ResearchGoalPreview.module.css";

const required = [{ required: true, whitespace: true, message: "请填写此项" }];
const operators = [">=", "<=", "=="].map(value => ({ value, label: value }));

function Metrics() {
  return <Form.List name={["acceptance", "metrics"]} initialValue={[{ operator: ">=" }]}>
    {(rows, { add, remove }) => <>
      {rows.map(({ key, name }, index) => <div key={key} className={styles.metric}>
        <Form.Item name={[name, "key"]} label={"指标 " + (index + 1)} rules={required}>
          <Input maxLength={120} />
        </Form.Item>
        <Form.Item name={[name, "operator"]} label="条件">
          <Select options={operators} />
        </Form.Item>
        <Form.Item name={[name, "value"]} label={"阈值 " + (index + 1)} rules={[{ required: true, message: "请填写阈值" }]}>
          <InputNumber />
        </Form.Item>
        {rows.length > 1 && <Button type="text" className={styles.remove} icon={<Trash2 size={15} />}
          title="移除指标" aria-label={"移除指标 " + (index + 1)} onClick={() => remove(name)} />}
      </div>)}
      {rows.length < 8 && <Button type="text" icon={<Plus size={15} />} onClick={() => add({ operator: ">=" })}>添加指标</Button>}
    </>}
  </Form.List>;
}

function Baseline() {
  const [enabled, setEnabled] = useState(false);
  return <>
    <Checkbox checked={enabled} onChange={event => setEnabled(event.target.checked)}>与基线对比</Checkbox>
    {enabled && <>
      <Form.Item label="基线报告" name={["acceptance", "reduction", "baseline"]} rules={required}>
        <Input placeholder="同一输入的 JSON 报告" />
      </Form.Item>
      <Form.Item label="降幅指标" name={["acceptance", "reduction", "key"]} rules={required}>
        <Input maxLength={120} />
      </Form.Item>
      <Form.Item label="最低降幅 (%)" name={["acceptance", "reduction", "minimumPercent"]}
        rules={[{ required: true, type: "number", min: 0.000001, max: 100, message: "请输入大于 0 且不超过 100 的百分比" }]}>
        <InputNumber />
      </Form.Item>
    </>}
  </>;
}

export function AcceptanceFields() {
  const [enabled, setEnabled] = useState(false);
  return <>
    <Checkbox checked={enabled} onChange={event => setEnabled(event.target.checked)}>指定验收条件</Checkbox>
    {enabled ? <>
      <Typography.Paragraph>用项目相对路径指定文件。报告须包含 candidateId、inputSha256 和各项数值。</Typography.Paragraph>
      <Form.Item label="输入文件" name={["acceptance", "input"]} rules={required}><Input /></Form.Item>
      <Form.Item label="验收报告" name={["acceptance", "report"]} rules={required}><Input placeholder="JSON 文件" /></Form.Item>
      <Form.Item label="还原文件" name={["acceptance", "output"]}><Input placeholder="可选，逐字节对照输入" /></Form.Item>
      <Metrics />
      <Baseline />
    </> : <Typography.Text type="secondary"> 未指定时先生成验收草案，等你确认后再执行。</Typography.Text>}
  </>;
}
