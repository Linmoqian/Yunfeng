// 本机 MCP 交办入口。授权通过后，先保存请求标识，再建立待确认任务。
// Created on 2026-11-30
// @author: https://github.com/Linmoqian

import { createHash, timingSafeEqual } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { isAbsolute, resolve } from "node:path";
import type { RouteResult } from "../routes.js";

export const MCP_TASK_SUBMISSION_PATH = "/internal/mcp/task-submit";
const MAX_BODY_BYTES = 24 * 1024;
const BODY_TIMEOUT_MS = 2000;
const IDENTIFIER = /^[A-Za-z0-9_-]{1,128}$/;
const SECRET = /^[A-Za-z0-9_-]{32,128}$/;
const HEX_DIGEST = /^[a-f0-9]{64}$/i;

type Mode = "development" | "research";
type Receipt =
  | { status: "reserved" | "pending" | "conflict" }
  | { status: "committed"; taskId: string };

interface SubmissionStore {
  reserveSubmission(scope: string, requestId: string, fingerprint: string): Receipt;
  completeSubmission(scope: string, requestId: string, taskId: string): void;
}

interface SubmissionPorts {
  store(): SubmissionStore;
  prepare(root: string, goal: string, mode: Mode): Promise<string>;
}

function result(status: number, body: Record<string, unknown>): RouteResult {
  return { status, body, headers: { Connection: "close" } };
}

function hash(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

export function mcpSubmissionGrant(env: NodeJS.ProcessEnv) {
  const projectId = env.YUNFENG_MCP_PROJECT_ID;
  const configuredRoot = env.YUNFENG_MCP_PROJECT_ROOT;
  const digest = env.YUNFENG_MCP_SUBMIT_TOKEN_SHA256;
  if (!projectId || !IDENTIFIER.test(projectId) || !configuredRoot || !isAbsolute(configuredRoot)
      || !digest || !HEX_DIGEST.test(digest)) return undefined;
  try {
    const root = realpathSync(resolve(configuredRoot));
    if (!statSync(root).isDirectory()) return undefined;
    const binding = hash(JSON.stringify(["task_submit", projectId, root]));
    return { projectId, root, tokenDigest: Buffer.from(digest, "hex"), binding, scope: binding.toString("hex") };
  } catch {
    return undefined;
  }
}

export type McpSubmissionGrant = NonNullable<ReturnType<typeof mcpSubmissionGrant>>;

function permits(req: IncomingMessage, grant: McpSubmissionGrant): boolean {
  if (req.socket.remoteAddress !== "127.0.0.1" || req.headers.origin !== undefined || req.headers["sec-fetch-site"] !== undefined) return false;
  const header = req.headers.authorization;
  const proof = req.headers["x-yunfeng-project-binding"];
  if (!header?.startsWith("Bearer ") || typeof proof !== "string" || !HEX_DIGEST.test(proof)) return false;
  const token = header.slice("Bearer ".length);
  return SECRET.test(token) && timingSafeEqual(hash(token), grant.tokenDigest) && timingSafeEqual(Buffer.from(proof, "hex"), grant.binding);
}

function readBody(req: IncomingMessage): Promise<unknown> {
  const length = req.headers["content-length"];
  if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] ?? "") || req.headers["transfer-encoding"]
      || typeof length !== "string" || !/^[1-9][0-9]{0,4}$/.test(length) || Number(length) > MAX_BODY_BYTES) {
    return Promise.resolve(undefined);
  }
  return new Promise((resolveBody) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    const timer = setTimeout(failed, BODY_TIMEOUT_MS);
    function done(value: unknown) {
      clearTimeout(timer);
      req.removeListener("data", data);
      req.removeListener("end", end);
      req.removeListener("error", failed);
      req.removeListener("aborted", failed);
      req.pause();
      resolveBody(value);
    }
    function failed() { done(undefined); }
    function data(chunk: Buffer) {
      bytes += chunk.length;
      if (bytes > MAX_BODY_BYTES) failed();
      else chunks.push(chunk);
    }
    function end() {
      if (bytes !== Number(length)) return failed();
      try { done(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)))); }
      catch { failed(); }
    }
    req.on("data", data);
    req.once("end", end);
    req.once("error", failed);
    req.once("aborted", failed);
  });
}

function parseSubmission(value: unknown): { projectId: string; requestId: string; goal: string; mode: Mode } | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  if (Object.keys(row).some((key) => !["projectId", "requestId", "goal", "mode"].includes(key))
      || typeof row.projectId !== "string" || !IDENTIFIER.test(row.projectId)
      || typeof row.requestId !== "string" || !IDENTIFIER.test(row.requestId)
      || (row.mode !== "development" && row.mode !== "research")
      || typeof row.goal !== "string" || row.goal.length > 4000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(row.goal)
      || !row.goal.trim()) return undefined;
  return { projectId: row.projectId, requestId: row.requestId, goal: row.goal.trim(), mode: row.mode };
}

export async function handleMcpSubmission(req: IncomingMessage, grant: McpSubmissionGrant | undefined, ports: SubmissionPorts): Promise<RouteResult> {
  if (!grant) return result(404, { code: "ACCESS_DENIED" });
  if (req.method !== "POST" || !permits(req, grant)) return result(403, { code: "ACCESS_DENIED" });
  const submission = parseSubmission(await readBody(req));
  if (!submission) return result(400, { code: "INVALID_INPUT" });
  const { projectId, requestId, goal, mode } = submission;
  if (projectId !== grant.projectId) return result(403, { code: "ACCESS_DENIED" });
  try {
    if (realpathSync(grant.root) !== grant.root || !statSync(grant.root).isDirectory()) return result(403, { code: "ACCESS_DENIED" });
  } catch { return result(403, { code: "ACCESS_DENIED" }); }

  const accepted = (taskId: string, replayed: boolean) => result(200, { projectId, requestId, taskId, mode, state: "accepted", replayed });
  const fingerprint = hash(JSON.stringify([mode, goal])).toString("hex");
  try {
    const store = ports.store();
    const receipt = store.reserveSubmission(grant.scope, requestId, fingerprint);
    if (receipt.status === "committed") return accepted(receipt.taskId, true);
    if (receipt.status === "pending") return result(409, { code: "OUTCOME_UNKNOWN", requestId });
    if (receipt.status === "conflict") return result(409, { code: "REQUEST_CONFLICT", requestId });
    const taskId = await ports.prepare(grant.root, goal, mode);
    store.completeSubmission(grant.scope, requestId, taskId);
    return accepted(taskId, false);
  } catch {
    return result(409, { code: "OUTCOME_UNKNOWN", requestId });
  }
}
