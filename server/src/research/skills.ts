/* 显式选择科研 skill，只载入限定目录内的有界说明文本。
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */
import { digest, skillPin, SkillError, type SkillPin } from "../runtime/skills.js";
import { lstat, open, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, sep, win32 } from "node:path";
import { DecisionBlocked } from "./decision/engine.js";
import { loadSkills, type Skill } from "../agent/sdk.js";

const excerptLimit = 600;

/** 旧调用仍只需提交名称，版本由服务端在选择时核实。 */
export function parseResearchSkills(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 5 || value.some((name) => typeof name !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(name))) throw new Error("科研 skills 需要最多五个合法名称");
  if (new Set(value).size !== value.length) throw new Error("科研 skills 不能重复");
  return [...value];
}

type Root = { path: string; source: SkillPin["source"] };

async function selectedFile(roots: Root[], name: string, required?: SkillPin["source"]) {
  for (const { path: root, source } of roots) {
    if (required && source !== required) continue;
    const file = join(root, name, "SKILL.md");
    try {
      const anchor = await realpath(root), target = await realpath(file);
      const path = relative(anchor, target);
      if (isAbsolute(path) || path === ".." || path.startsWith(`..${sep}`)) throw new Error(`科研 skill 越出资源目录：${name}`);
      if (!(await lstat(file)).isFile()) throw new Error(`科研 skill 必须是普通文件：${name}`);
      return { file: target, source };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  throw new Error(`科研 skill 不存在：${name}`);
}

/** 只选正文里的完整方法和限制，排除示例、代码与个人目录。 */
function methodLines(content: string) {
  const body = content.replace(/^---\r?\n[\s\S]*?\n---(?:\r?\n|$)/, "").replace(/^```[\s\S]*?^```.*$/gm, "");
  const constraints: string[] = [], methods: string[] = [];
  for (const section of body.split(/(?=^#{1,6}\s)/m)) {
    const title = section.match(/^#{1,6}\s+(.+)/)?.[1] ?? "";
    if (/示例|例子|附录|相关技能|参考文献|examples?|appendix|related skills|^citing |^references$/i.test(title)) continue;
    const mandatory = /限制|约束|安全|权限|rules|safety|constraints/i.test(title);
    const text = section.replace(/^#{1,6}\s+.+/, "").replace(/(?<!\n)\r?\n(?!\s*(?:[\r\n]|[-*+] |\d+[.)] ))/g, " ");
    for (const part of text.split(/\r?\n|(?<=[。！？])|(?<=\.) (?=[A-Z])/)) {
      const line = part.trim();
      if (!line) continue;
      if (mandatory || /必须|禁止|不得|不可|\b(must|never|required)\b/i.test(line)) constraints.push(line);
      else methods.push(line);
    }
  }
  return { constraints, methods };
}

function skillSummary(name: string, content: string, description: string) {
  const { constraints, methods } = methodLines(content);
  const lines = [...new Set(constraints)];
  if (lines.join("\n").length > excerptLimit) throw Error(`科研技能约束过长，请精简后再选择：${name}`);
  for (const method of new Set(methods)) {
    if (lines.join("\n").length + method.length + 1 <= excerptLimit) lines.push(method);
  }
  const excerpt = lines.length ? lines.join("\n") : description;
  if (excerpt.length > excerptLimit) throw Error(`科研技能说明过长，请精简后再选择：${name}`);
  return `方法节选 ${name} ${digest(content)}\n${excerpt}`;
}

/** 编号只在本次请求内有效；Windows 和 POSIX 路径都可能来自跨平台技能。 */
function pathReferences(line: string, paths: Map<string, number>) {
  const projected = line.replace(/`([^`]+)`/g, (source, value: string) => {
    if (!win32.isAbsolute(value)) return source;
    if (!paths.has(value)) paths.set(value, paths.size + 1);
    return "`本机路径#" + paths.get(value) + "`";
  });
  // 散写路径可能含空格，猜测路径终点会误删后面的限制。
  const local = /(?<!\w)(?:[a-z]:[\\/]|file:[\\/])|\\\\|(?<![\p{L}\d._/])\/[\p{L}\d._-]/iu;
  const adjacent = /\p{Script=Han}\/(?:home|users|root|volumes|private|mnt|tmp)\//iu;
  if (local.test(projected) || adjacent.test(projected)) {
    throw new DecisionBlocked("科研技能含边界不明的本机路径，请改用项目相对路径并核对版本");
  }
  return projected;
}

/** 在版本核验后按请求合并完全相同的语句，各技能仍保留独立名称和摘要。 */
export function selectedMethods(prompts: readonly string[]) {
  const paths = new Map<string, number>();
  const seen = new Set<string>();
  return prompts.map(prompt => {
    const [title, ...lines] = prompt.split("\n");
    const kept: string[] = [];
    for (const line of lines) {
      if (seen.has(line)) continue;
      seen.add(line);
      kept.push(pathReferences(line, paths));
    }
    if (kept.join("\n").length > excerptLimit) throw new DecisionBlocked("科研技能的路径引用过长，请精简后核对版本");
    return [title, ...kept].join("\n");
  });
}

async function readSkill(file: string, name: string) {
  const handle = await open(file, "r");
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > 32768) throw new Error(`科研 skill 超过 32 KiB：${name}`);
    const buffer = Buffer.alloc(32769);
    let size = 0;
    while (size < buffer.length) {
      const { bytesRead } = await handle.read(buffer, size, buffer.length - size, size);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size > 32768) throw new Error(`科研 skill 超过 32 KiB：${name}`);
    return { content: buffer.subarray(0, size).toString("utf8"), size };
  } finally { await handle.close(); }
}

function skillRoots(cwd: string, agentDir: string): Root[] {
  return [
    { path: join(cwd, ".lin/skills"), source: "project" },
    { path: join(cwd, ".agents/skills"), source: "workspace" },
    { path: join(agentDir, "skills"), source: "user" },
  ];
}

/** 目录存在、检索失败或名称保留时均不允许遮蔽，即使文件当前损坏。 */
export async function protectSkill(cwd: string, agentDir: string, name: string) {
  const denied = new SkillError(403, "不能覆盖已有技能或安全规则");
  if (/^(?:research|system|security|safety|permission|tool)-policy$/.test(name)) throw denied;
  for (const root of skillRoots(cwd, agentDir)) {
    try { await lstat(join(root.path, name)); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw denied;
    }
    throw denied;
  }
}

/** SDK 只解析显式选择的元信息，不开放读取或执行工具。 */
export async function loadResearchSkills(cwd: string, agentDir: string, names: readonly string[], pinsByName?: readonly SkillPin[]) {
  parseResearchSkills(names);
  const roots = skillRoots(cwd, agentDir);
  const skills: Skill[] = [], prompts: string[] = [], pins: SkillPin[] = [];
  let total = 0;
  for (const name of names) {
    const required = pinsByName?.find(pin => pin.name === name)?.source;
    const { file, source } = await selectedFile(roots, name, required);
    const { content, size } = await readSkill(file, name);
    if ((total += size) > 65536) throw new Error("科研 skill 总大小超过 64 KiB");
    const loaded = loadSkills({ cwd, agentDir, skillPaths: [file], includeDefaults: false });
    if (loaded.skills.length !== 1 || loaded.skills[0]!.name !== name || loaded.diagnostics.length) throw new Error(`科研 skill 元信息无效：${name}`);
    skills.push(loaded.skills[0]!);
    const summary = skillSummary(name, content, loaded.skills[0]!.description);
    prompts.push(summary);
    pins.push(skillPin(name, source, content, summary));
  }
  return { skills, prompts, pins, total };
}
