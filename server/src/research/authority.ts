// 科研任务的自治级别和数据用途由服务端按已登记权限校验。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { DecisionBlocked } from "./decision/engine.js";
import type { ResearchCheckpoint } from "./types.js";
import { record } from "./values.js";

export class AuthorityError extends DecisionBlocked {}

const levels = ["L0", "L1", "L2", "L3", "L4", "L5"] as const;
const uses = ["read", "process", "model", "share", "persist", "export", "publish"] as const;
export type DataUse = typeof uses[number];
export interface Authority {
  level: typeof levels[number];
  uses: DataUse[];
  trust?: import("./authority-grants.js").TaskTrust;
}

export function parseAuthority(input: unknown): Authority | undefined {
  if (input === undefined) return;
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new AuthorityError("科研授权需要结构化对象");
  const policy = record(input);
  const level = levels.find(level => level === policy.level);
  if (!level || Object.keys(policy).some(key => key !== "level" && key !== "uses")) throw new AuthorityError("科研自治级别或授权字段无效");
  const requested = policy.uses;
  if (!Array.isArray(requested) || requested.length > uses.length) throw new AuthorityError("请逐项指定科研数据用途");
  const allowed = uses.filter(use => requested.includes(use));
  if (allowed.length !== requested.length) throw new AuthorityError("科研数据用途重复或无效");
  const authority = { level, uses: allowed };
  verifyLocalUse(authority);
  return authority;
}

/** 自动观察会读取原始事实、处理并保存可恢复检查点，须在首次读文件前全部获准。 */
export function verifyLocalUse(authority?: Authority) {
  if (!authority) return;
  const required = { read: "读取", process: "本地处理", persist: "持久化" } as const;
  for (const use of Object.keys(required) as (keyof typeof required)[]) {
    if (!authority.uses.includes(use)) throw new AuthorityError("科研观察未获准" + required[use] + "，请改用授权的脱敏副本");
  }
}

export function verifyModelUse(state: ResearchCheckpoint) {
  verifyLocalUse(state.authority);
  if (state.authority?.level === "L0") throw new DecisionBlocked("L0 仅观察，请在本机核对资料");
  if (state.authority && !state.authority.uses.includes("model")) {
    throw new DecisionBlocked("未获准模型外发，保留原目标。请在本机核对数据，或对脱敏副本单独授权");
  }
}
