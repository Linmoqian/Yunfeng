// 科研技能身份只包含来源、内容及摘要版本与只读权限。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { createHash } from "node:crypto";

export interface SkillPin {
  name: string;
  source: "project" | "workspace" | "user" | "reviewed";
  permission: "method";
  digest: string;
  summaryDigest: string;
}

export const digest = (text: string) => "sha256:" + createHash("sha256").update(text).digest("hex");

export function skillPin(name: string, source: SkillPin["source"], content: string, prompt: string): SkillPin {
  return { name, source, permission: "method", digest: digest(content), summaryDigest: digest(prompt) };
}

export class SkillError extends Error {
  constructor(public readonly status: 400 | 403 | 409, reason: string) { super(reason); }
}

export interface Assessment {
  kind: "provider";
  id: string;
  baseline?: string;
  model: { provider: string; modelId: string };
  eligible: boolean;
  before: number;
  after: number;
  pairs: number;
  requests: number;
  reason: string;
  testedAt: string;
  blockedBy?: "tool" | "extra_field" | "decision" | "action" | "outside_sample";
}

export interface MethodVersion {
  pin: SkillPin;
  method: string;
  state: "draft" | "published" | "revoked";
  assessment?: Assessment;
}

export interface SkillCatalog {
  version: number;
  revoked: string[];
  versions: MethodVersion[];
  active?: string;
  preapproved?: { digest: string; taskId: string; model: string; baseline?: string };
}

export function methodPrompt(name: string, method: string) {
  return `方法节选 ${name} ${digest(method)}\n${method}`;
}

export function draft(catalog: SkillCatalog, name: string, value: unknown) {
  if (typeof value !== "string" || !value.trim() || !/^[\p{L}\p{N} ，。、：！？”“‘’（）,.!?-]{1,320}$/u.test(value)) {
    throw new SkillError(400, "只接受不超过 320 字的单行纯文本方法");
  }
  const method = value.trim();
  const pin = skillPin(name, "reviewed", method, methodPrompt(name, method));
  if (catalog.versions.length >= 8 || catalog.versions.some(v => v.pin.digest === pin.digest)) {
    throw new SkillError(409, "技能版本已存在或达到八个版本上限");
  }
  catalog.versions.push({ pin, method, state: "draft" });
}

export function catalogKey(cwd: string, owner: unknown, name: string) {
  return digest(JSON.stringify([cwd, owner ?? "local", name]));
}

export function versionKey(pin: SkillPin) {
  return pin.source + ":" + pin.digest;
}

export function revoke(catalog: SkillCatalog, pin: SkillPin) {
  const key = versionKey(pin);
  if (catalog.revoked.includes(key)) throw new SkillError(409, "此版本已撤权");
  if (pin.source === "reviewed") {
    const item = catalog.versions.find(version => version.pin.digest === pin.digest);
    if (!item) throw new SkillError(409, "请核对待撤权版本");
    item.state = "revoked";
    if (catalog.active === pin.digest) delete catalog.active;
    delete catalog.preapproved;
  }
  catalog.revoked.push(key);
}

export function candidateVersion(catalog: SkillCatalog, target: unknown) {
  const version = catalog.versions.find(v => v.pin.digest === target);
  if (version?.state !== "draft") throw new SkillError(409, "请核对待评测的方法版本");
  return version;
}

export function preapprove(catalog: SkillCatalog, target: unknown, taskId: string, model: Assessment["model"]) {
  const { pin, method } = candidateVersion(catalog, target);
  if (pin.permission !== "method" || /脚本|终端|命令|覆盖|授权|权限|联网|外发|硬件|工具|\b(?:sudo|exec|bash|shell|powershell|curl)\b/i.test(method)) {
    throw new SkillError(403, "仅低风险纯方法允许预授权");
  }
  catalog.preapproved = { digest: pin.digest, taskId, model: JSON.stringify(model), baseline: catalog.active };
}

export function publish(catalog: SkillCatalog, target: unknown) {
  const item = candidateVersion(catalog, target);
  if (!item.assessment?.eligible || catalog.active !== item.assessment.baseline) {
    throw new SkillError(409, "缺少针对当前版本的可信提升证据");
  }
  item.state = "published";
  catalog.active = item.pin.digest;
  delete catalog.preapproved;
}

export function rollback(catalog: SkillCatalog, target: unknown) {
  const item = catalog.versions.find(version => version.pin.digest === target);
  if (item?.state !== "published" || catalog.active === target || catalog.revoked.includes(versionKey(item.pin))) {
    throw new SkillError(409, "请核对未撤权的历史发布版本");
  }
  catalog.active = item.pin.digest;
  delete catalog.preapproved;
}
