/* 选择当前电脑的项目和模型，提交首条消息后才创建任务
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */
import { Monitor, Folder } from "lucide-react";
import type { ModelOption } from "@/lib/types";
import type { UseModelsResult } from "@/hooks/useModels";
import { SessionBar } from "./SessionBar";
import { Composer } from "./Composer";
import { ModelMenu } from "./ModelMenu";
import { MapleMark } from "./MapleMark";

export interface Draft {
  message: string;
  cwd: string;
  model?: ModelOption;
}

interface Props {
  computer: string;
  folders: string[];
  models: UseModelsResult;
  draft: Draft;
  change: (draft: Draft) => void;
  busy: boolean;
  offline: boolean;
  open: () => void;
  demo: boolean;
  files: () => void;
  terminal: () => void;
  computers: () => void;
  send: (message: string) => Promise<void>;
}

export function NewTask({ computer, folders, models, draft, change, busy, offline, open, demo, files, terminal, computers, send }: Props) {
  const defaultModel = models.models?.defaultModel;
  return <>
    <SessionBar title="新会话" computer={computer} demo={demo} open={open} files={files} />
    <div className="task-setup">
      <MapleMark size={44} />
      <h2>从哪里开始？</h2>
      <button onClick={computers} disabled={busy}><Monitor size={18} />{computer}</button>
      <label><Folder size={18} />
        <select aria-label="项目目录" value={draft.cwd} disabled={busy}
          onChange={e => change({ ...draft, cwd: e.target.value })}>
          <option value="">默认目录</option>
          {[...new Set([...folders, draft.cwd])].filter(Boolean).map(path =>
            <option key={path} value={path}>{path}</option>)}
        </select>
      </label>
      <p>{busy ? "正在创建任务…" : "发送第一条消息后创建任务"}</p>
    </div>
    <Composer terminal={terminal} disabled={busy || offline} value={draft.message} onSend={send}
      onChange={message => change({ ...draft, message })}>
      <ModelMenu disabled={busy} options={models.options}
        currentModel={draft.model ?? models.findModel(defaultModel?.provider, defaultModel?.modelId)}
        onSelect={(provider, id) => change({ ...draft, model: models.findModel(provider, id) ?? undefined })} />
    </Composer>
  </>;
}
