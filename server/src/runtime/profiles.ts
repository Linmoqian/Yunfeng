// 定义跨会话复用的本机主体档案，能力声明和执行时可用性分别处理。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { randomUUID } from "node:crypto";

const kinds = ["model", "tool", "skill", "knowledge", "goal", "subscription", "budget", "device", "resource"] as const;
type Kind = typeof kinds[number];

interface Declaration {
  kind: Kind;
  ref: string;
  version: number;
}

interface Membership {
  teamId: string;
  nodeId: string;
  memberId: string;
}

export interface AgentProfile {
  id: string;
  name: string;
  version: 1;
  declarations: Declaration[];
  memberships: Membership[];
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function declaration(value: unknown): value is Declaration {
  if (!record(value) || Object.keys(value).length !== 3) return false;
  const { kind, ref, version } = value;
  return kinds.some(key => key === kind) && typeof ref === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/.test(ref)
    && typeof version === "number" && Number.isSafeInteger(version) && version > 0;
}

function membership(value: unknown): value is Membership {
  if (!record(value) || Object.keys(value).length !== 3) return false;
  return [value.teamId, value.nodeId, value.memberId].every(id =>
    typeof id === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id));
}

function validList<T>(
  rows: unknown, limit: number, valid: (value: unknown) => value is T, key: (value: T) => string,
): rows is T[] {
  if (!Array.isArray(rows) || rows.length > limit || !rows.every(valid)) return false;
  return new Set(rows.map(key)).size === rows.length;
}

function validName(value: string) {
  return value.length > 0 && value.length <= 80 && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value);
}

/** 仅记录稳定引用，模型、硬件或资源的现场状态不固化到档案。 */
export function newProfile(name: string, declarations: unknown = [], memberships: unknown = []): AgentProfile | undefined {
  if (!validName(name)) return;
  if (!validList(declarations, 64, declaration, row => row.kind + ":" + row.ref)) return;
  if (!validList(memberships, 32, membership, row => [row.teamId, row.nodeId, row.memberId].join(":"))) return;
  return { id: randomUUID(), name, version: 1, declarations, memberships };
}

export function publicProfile(agent: AgentProfile) {
  const { id, name, version, declarations = [], memberships = [] } = agent;
  const availability = declarations.filter(row => ["model", "device", "resource"].includes(row.kind))
    .map(({ kind, ref }) => ({ kind, ref, status: "unverified", reason: "runtime_check_required" }));
  return {
    id, name, source: "local_registration", version, activation: "on_demand",
    declarations: declarations.map(({ kind, ref, version }) => ({ kind, ref, version, source: "declared" })),
    permissions: [], availability,
    memberships: memberships.map(({ teamId, nodeId, memberId }) => ({
      teamId, nodeId, memberId, version: 1, source: "declared", status: "unverified", reason: "team_proof_required",
    })),
  };
}
