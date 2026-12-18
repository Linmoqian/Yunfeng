/* 显式资源加载器：隔离用户包配置，只加载选中 skill 与宿主内置事件扩展。
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { type Skill, DefaultResourceLoader, SettingsManager, type ExtensionFactory } from "../agent/sdk.js";
import { loadResearchSkills, selectedMethods } from "./skills.js";
import type { PiResearchBridge } from "./hooks/pi-bridge.js";
export interface ResearchResources {
  skills?: readonly string[];
  bridge?: PiResearchBridge;
  verifySkills?: () => Promise<readonly string[]>;
}

/** SDK 默认附带绝对工作目录。模型只需要项目内相对路径，宿主目录保持不变。 */
const relativeProject: ExtensionFactory = pi => {
  pi.on("before_agent_start", event => { event.systemPromptOptions.cwd = "."; });
};

type CachedSkills = { signature: string; value: { skills: Skill[]; prompts: string[] } };
const skillCache = new WeakMap<ResearchResources, CachedSkills>();

async function skillsSignature(cwd: string, agentDir: string, names: readonly string[]): Promise<string> {
  if (!names.length) return "empty";
  const roots = [join(cwd, ".lin/skills"), join(cwd, ".agents/skills"), join(agentDir, "skills")];
  const entries = await Promise.all(names.flatMap((name) => roots.map(async (root) => {
    const file = join(root, name, "SKILL.md");
    try {
      const info = await lstat(file, { bigint: true });
      return `${file}:${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}:${info.isSymbolicLink()}`;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return `${file}:missing`;
      return `${file}:err`;
    }
  })));
  return entries.join("|");
}

async function resolveSkills(cwd: string, agentDir: string, options: ResearchResources) {
  const names = options.skills ?? [];
  const signature = await skillsSignature(cwd, agentDir, names);
  const cached = skillCache.get(options);
  if (cached && cached.signature === signature) return cached.value;
  const loaded = await loadResearchSkills(cwd, agentDir, names);
  const after = await skillsSignature(cwd, agentDir, names);
  if (after === signature) skillCache.set(options, { signature, value: loaded });
  return loaded;
}

/** 资源发现使用空的内存设置，避免 reload 解析用户配置的 npm/git 包或任意扩展。 */
export async function researchResources(cwd: string, agentDir: string, phase: string, contract: string, options: ResearchResources) {
  const available = options.verifySkills ? await options.verifySkills()
    : (await resolveSkills(cwd, agentDir, options)).prompts;
  const prompts = ["decide", "plan", "reflect"].includes(phase) ? selectedMethods(available) : [];
  const extensionFactories = [{ name: "research-project", factory: relativeProject }];
  if (options.bridge) extensionFactories.push({ name: "yunfeng-research", factory: options.bridge.extension(phase) });
  const loader = new DefaultResourceLoader({ cwd, agentDir, settingsManager: SettingsManager.inMemory({ packages: [], extensions: [], skills: [], prompts: [], themes: [] }),
    noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
    systemPrompt: contract, appendSystemPrompt: [],
    extensionFactories, ...(options.bridge ? { eventBus: options.bridge.eventBus } : {}),
    skillsOverride: () => ({ skills: [], diagnostics: [] }), appendSystemPromptOverride: () => prompts,
  });
  await loader.reload();
  if (loader.getExtensions().errors.length) throw new Error("科研内置事件扩展加载失败");
  return loader;
}
