/* 个人 Agent 的资源、文稿和设备视图；新增工具保存页面内状态。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { isTauri } from "@tauri-apps/api/core";
import { Button } from "antd";
import { Activity, ExternalLink } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { findWorkbenchTool } from "../workbenchTools";
import styles from "./UtilityPanels.module.css";
import shell from "./WorkspaceShell.module.css";
import { DeviceProfile } from "./DeviceProfile";
const TerminalPanel = lazy(() => import("./TerminalPanel").then((module) => ({ default: module.TerminalPanel })));
const EvaluationPanel = lazy(() => import("../../evaluation/EvaluationPanel").then((module) => ({ default: module.EvaluationPanel })));
const BiologyLanguagePanel = lazy(() => import("../../biology-language/BiologyLanguagePanel").then((module) => ({ default: module.BiologyLanguagePanel })));
import { SharedUtility } from "./SharedUtility";
import { isSharedComponent, openComponentWindow, sharingError } from "../services/componentSharing";

export function WorkspaceUtility({ id, title, independent = false }: { id: string; title: string; independent?: boolean }) {
  if (id === "tool-terminal") return <Suspense fallback={<p role="status">正在加载终端…</p>}><TerminalPanel /></Suspense>;
  if (id === "tool-evaluation") return <Suspense fallback={null}><EvaluationPanel /></Suspense>;
  if (id === "tool-biology-language") return <Suspense fallback={null}><BiologyLanguagePanel /></Suspense>;
  return <UtilityPanel id={id} title={title} independent={independent} />;
}

function ResourcePanel({ independent }: { independent: boolean }) {
  const [notice, setNotice] = useState("");
  return <div className={styles.resourceHost} data-agent-component="resources">
    <SharedUtility component="resources" actions={!independent && isTauri() &&
      <Button title="独立窗口" aria-label="独立窗口" icon={<ExternalLink size={15} />}
        onClick={() => void openComponentWindow("resources").catch(reason => setNotice(sharingError(reason)))} />} />
    {notice && <p role="alert">{notice}</p>}
  </div>;
}

function UtilityPanel({ id, title, independent }: { id: string; title: string; independent: boolean }) {
  const [notice, setNotice] = useState("");
  const tool = findWorkbenchTool(id);
  const component = tool?.id ?? "";
  const device = component === "devices";
  const shared = isSharedComponent(component);
  if (component === "resources") return <ResourcePanel independent={independent} />;
  return <section className={styles.resourceStage} aria-label={title} data-agent-component={shared ? component : undefined}>
    <UtilityHeader id={id} title={title} independent={independent} setNotice={setNotice} />
    {shared && <SharedUtility component={component} />}
    {device && <DeviceProfile />}
    {tool?.id === "resourceMonitor" && <div className={shell.empty}><Activity size={32} /><h3>计算机资源</h3><p>等待接入现有服务的设备指标。</p></div>}
    {notice && <p className={shell.notice} role="status">{notice}</p>}
    {!device && !shared && <p className={styles.hint}>此视图只保存当前界面的交互状态。</p>}
  </section>;
}

function UtilityHeader({ id, title, independent, setNotice }: {
  id: string; title: string; independent: boolean; setNotice: (message: string) => void;
}) {
  const tool = findWorkbenchTool(id);
  const Icon = tool?.icon;
  const component = tool?.id ?? "";
  const device = component === "devices";
  const shared = isSharedComponent(component);
  return (
    <header className={styles.sectionTitle}><h1 className={styles.resourceTitle}>{Icon && <Icon size={21} aria-hidden="true" />}{title}</h1><span>{device ? "Rust 本机档案" : shared ? "共享组件" : "前端交互预览"}</span>
      {shared && !independent && <Button icon={<ExternalLink size={15} />} onClick={() => { void openComponentWindow(component).catch((reason) => setNotice(sharingError(reason))); }}>独立窗口</Button>}
    </header>
  );
}
