/* 收集工作流运行使用的项目议题、模型和并发设置。
 * Created on 2026-12-02
 * @author: https://github.com/Linmoqian
 */
import { Alert, Form, Modal, Select } from "antd";
import { useEffect, useState } from "react";
import { loadModelCatalog, type ModelCatalog } from "../../../services/taskService";
import type { Task } from "../types";
import { WORKFLOW_CONCURRENCY_LIMIT, WORKFLOW_ISSUE_LIMIT, workflowRuns } from "./runner";
import styles from "./WorkflowRunPanel.module.css";

interface WorkflowRunConfigProps {
  projectId: string;
  projectName: string;
  workspacePath: string;
  issues: Task[];
  onClose: () => void;
}

const defaultModelValue = "default";
const concurrencyOptions = Array.from({ length: WORKFLOW_CONCURRENCY_LIMIT }, (_, index) => ({
  label: `${index + 1} 个代理`,
  value: index + 1,
}));

function modelKey(provider: string, modelId: string) {
  return JSON.stringify([provider, modelId]);
}

export function WorkflowRunConfig({ projectId, projectName, workspacePath, issues, onClose }: WorkflowRunConfigProps) {
  const [selected, setSelected] = useState<string[]>([]);
  const [concurrency, setConcurrency] = useState(2);
  const [selectedModel, setSelectedModel] = useState(defaultModelValue);
  const [catalog, setCatalog] = useState<ModelCatalog | null>(null);
  const [modelError, setModelError] = useState("");
  const [startError, setStartError] = useState("");
  const projectIssues = issues.filter((issue) => issue.projectId === projectId && !issue.archivedAt);
  const selectedIssues = projectIssues.filter((issue) => selected.includes(issue.id));
  const defaultModel = catalog?.defaultModel;
  const defaultName = defaultModel && (catalog.models.find((model) =>
    model.id === defaultModel.modelId && model.provider === defaultModel.provider,
  )?.name ?? defaultModel.modelId);
  const modelOptions = (catalog?.models ?? []).map((model) => ({
    label: `${model.name} · ${model.provider}`,
    value: modelKey(model.provider, model.id),
    model: { provider: model.provider, modelId: model.id },
  }));

  useEffect(() => {
    const controller = new AbortController();
    void loadModelCatalog(workspacePath, controller.signal).then((result) => {
      if (!controller.signal.aborted) setCatalog(result);
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        const detail = error instanceof Error ? error.message : "读取失败";
        setModelError(`无法读取模型目录，将使用工作区默认模型。${detail}`);
      }
    });
    return () => controller.abort();
  }, [workspacePath]);

  function start() {
    if (!selectedIssues.length || selectedIssues.length > WORKFLOW_ISSUE_LIMIT) return;
    setStartError("");
    const model = selectedModel === defaultModelValue ? defaultModel ?? undefined
      : modelOptions.find((option) => option.value === selectedModel)?.model;
    try {
      workflowRuns.start({
        projectId,
        projectName,
        cwd: workspacePath,
        issues: selectedIssues.map(({ id, identifier, title, status }) => ({ id, identifier, title, status })),
        model,
        concurrency,
      });
      onClose();
    } catch (error) {
      setStartError(error instanceof Error ? error.message : "启动工作流失败");
    }
  }

  return <Modal title="配置议题工作流" open onCancel={onClose} onOk={start} okText="开始运行" cancelText="取消"
    okButtonProps={{ disabled: selectedIssues.length === 0 }}>
    <Form layout="vertical" className={styles.configuration}>
      <Form.Item label="议题" htmlFor="workflow-issue-select"
        extra={`请选择最多 ${WORKFLOW_ISSUE_LIMIT} 个议题。模型会接收所选议题的标题和状态。`}>
        <Select id="workflow-issue-select" mode="multiple" maxCount={WORKFLOW_ISSUE_LIMIT} value={selected}
          showSearch={{ optionFilterProp: "label" }} placeholder="选择议题" onChange={setSelected}
          options={projectIssues.map(({ id, identifier, title }) => ({ label: `${identifier} ${title}`, value: id }))}
          notFoundContent={projectIssues.length ? "未找到匹配议题" : "此项目暂无可选议题"} />
      </Form.Item>
      <Form.Item label="子代理模型" htmlFor="workflow-model-select">
        <Select id="workflow-model-select" value={selectedModel} onChange={setSelectedModel}
          showSearch={{ optionFilterProp: "label" }} loading={!catalog && !modelError}
          options={[{ label: defaultName ? `工作区默认 · ${defaultName}` : "工作区默认", value: defaultModelValue }, ...modelOptions]} />
      </Form.Item>
      <Form.Item label="最大并发数" htmlFor="workflow-concurrency-select">
        <Select id="workflow-concurrency-select" value={concurrency} onChange={setConcurrency} options={concurrencyOptions} />
      </Form.Item>
    </Form>
    {modelError && <Alert className={styles.alert} type="warning" showIcon message={modelError} />}
    {startError && <Alert className={styles.alert} type="error" showIcon message={startError} />}
  </Modal>;
}
