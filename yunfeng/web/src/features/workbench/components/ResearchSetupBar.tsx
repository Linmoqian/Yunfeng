/* 科研草稿启动轻配置：默认收起为单行胶囊，按需设置项目目录、预算上限与研究 skill。
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */
import { FolderOpen, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { browseDirectories } from "../../../services/taskService";
import styles from "./ResearchSetupBar.module.css";

export interface ResearchDraftConfig {
  cwd: string;
  decisionBudget: string;
  skills: string;
}

export function normalizeResearchDraftConfig(config: ResearchDraftConfig): {
  cwd?: string;
  decisionBudget?: number;
  skills?: string[];
} {
  const cwd = config.cwd.trim();
  const parsedBudget = Number(config.decisionBudget.trim());
  const decisionBudget = config.decisionBudget.trim() && Number.isFinite(parsedBudget) && parsedBudget > 0 && parsedBudget <= 1000 ? parsedBudget : undefined;
  const skills = config.skills
    .split(/[,，\s]+/)
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 5);
  return {
    ...(cwd ? { cwd } : {}),
    ...(decisionBudget !== undefined ? { decisionBudget } : {}),
    ...(skills.length ? { skills } : {}),
  };
}

export function ResearchSetupBar({ value, onChange }: {
  value: ResearchDraftConfig;
  onChange: (next: ResearchDraftConfig) => void;
}) {
  const [open, setOpen] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const [dirs, setDirs] = useState<{ name: string; path: string }[]>([]);
  const normalized = normalizeResearchDraftConfig(value);
  const configuredCount = [normalized.cwd, normalized.decisionBudget, normalized.skills?.length].filter(Boolean).length;

  async function loadDirs() {
    setBrowsing(true);
    try {
      const result = await browseDirectories(value.cwd.trim() || undefined);
      setDirs(result.directories.slice(0, 8));
      if (!value.cwd.trim() && result.path) onChange({ ...value, cwd: result.path });
    } catch {
      setDirs([]);
    } finally {
      setBrowsing(false);
    }
  }

  return (
    <div className={styles.wrap}>
      <button
        type="button"
        className={styles.toggle}
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <SlidersHorizontal size={13} aria-hidden="true" />
        <span>{configuredCount > 0 ? `研究参数（已设 ${configuredCount} 项）` : "配置研究参数"}</span>
      </button>
      {open ? (
        <div className={styles.panel} role="region" aria-label="研究启动参数">
          <label className={styles.field}>
            <span>项目目录</span>
            <div className={styles.row}>
              <input
                type="text"
                aria-label="项目目录"
                placeholder="默认当前服务目录"
                value={value.cwd}
                onChange={(event) => onChange({ ...value, cwd: event.target.value })}
              />
              <button type="button" className={styles.browse} disabled={browsing} onClick={() => void loadDirs()} aria-label="浏览项目目录">
                <FolderOpen size={13} aria-hidden="true" />
                <span>浏览</span>
              </button>
            </div>
          </label>
          {dirs.length > 0 ? (
            <div className={styles.dirList}>
              {dirs.map((dir) => (
                <button key={dir.path} type="button" className={styles.dirChip} onClick={() => { onChange({ ...value, cwd: dir.path }); setDirs([]); }}>
                  {dir.name}
                </button>
              ))}
            </div>
          ) : null}
          <div className={styles.grid}>
            <label className={styles.field}>
              <span>成本预算</span>
              <input
                type="number"
                aria-label="成本预算"
                min={1}
                max={1000}
                placeholder="默认 10"
                value={value.decisionBudget}
                onChange={(event) => onChange({ ...value, decisionBudget: event.target.value })}
              />
            </label>
            <label className={styles.field}>
              <span>研究技能（逗号分隔，最多 5 项）</span>
              <input
                type="text"
                aria-label="研究技能"
                placeholder="如 experimental-design"
                value={value.skills}
                onChange={(event) => onChange({ ...value, skills: event.target.value })}
              />
            </label>
          </div>
        </div>
      ) : null}
    </div>
  );
}
