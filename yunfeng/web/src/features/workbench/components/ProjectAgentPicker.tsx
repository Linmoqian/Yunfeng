// 只有所选项目返回已登记主体时才展示选择器，默认使用本机。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { Form, Select } from "antd";
import { useEffect, useState } from "react";
import { availableAgents, type ProjectAgent } from "../../../services/runtimeService";

function Choices({ cwd }: { cwd: string }) {
  const [agents, setAgents] = useState<ProjectAgent[]>([]);
  const selected = Form.useWatch("agentId");
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void availableAgents(cwd, controller.signal).then(rows => {
        if (!controller.signal.aborted) setAgents(rows);
      }).catch(() => { /* 旧服务和无权访问的目录沿用默认本机。 */ });
    }, 400);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [cwd]);
  if (!agents.length) return null;
  return <Form.Item label="执行主体" name="agentId" preserve={false} extra={selected && "主体 ID · " + selected}>
    <Select allowClear placeholder="默认本机" options={agents.map(row => ({ label: row.name, value: row.id }))} />
  </Form.Item>;
}

export function ProjectAgentPicker() {
  return <Form.Item noStyle shouldUpdate={(prev, next) => prev.cwd !== next.cwd}>
    {form => {
      const path: string = form.getFieldValue("cwd")?.trim() ?? "";
      if (!/^(?:[a-z]:[\\/]|\/|\\\\)/i.test(path)) return null;
      return <Choices key={path} cwd={path} />;
    }}
  </Form.Item>;
}
