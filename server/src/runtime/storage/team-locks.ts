// 同一用户的不同服务共享项目预留及待核对的接收凭据，不登记文件路径和正文。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { createHash } from "node:crypto";
import { closeSync, lstatSync, mkdirSync, openSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { TeamAssignment, TeamResource, TeamReceipt } from "../assignment.js";
import { conflict, deny, TeamError } from "../team-policy.js";
import { finishCopy } from "./team-target.js";

interface Task { id: string; cwd: string; assignment?: TeamAssignment }
interface Claim { owner: string; project: string; execution: string; generation: number }

function hash(...items: string[]) {
  return createHash("sha256").update(JSON.stringify(items)).digest("hex");
}

function canonical(directory: string) {
  if (!isAbsolute(directory) || /^[\\/]{2}/.test(directory)) deny();
  const actual = realpathSync.native(directory);
  if (resolve(directory) !== actual) deny();
  return actual;
}

function directoryId(directory: string) {
  const info = statSync(canonical(directory), { bigint: true });
  if (!info.isDirectory() || !info.ino) deny();
  return hash(String(info.dev), String(info.ino));
}

function privateFile(path: string) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info) return;
  if (!info.isFile() || info.nlink !== 1) deny();
  if (process.platform !== "win32" && (info.mode & 0o077)) deny();
}

function privateDirectory(parent: string, name: string, disallowed: number) {
  const path = join(parent, name);
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const info = lstatSync(path);
  if (!info.isDirectory() || info.isSymbolicLink()) deny();
  if (process.platform !== "win32" && (info.mode & disallowed)) deny();
  return canonical(path);
}

function lockFile() {
  const home = canonical(process.env.YUNFENG_RUNTIME_HOME?.trim() || homedir());
  const root = privateDirectory(home, ".lin", 0o022);
  const dir = privateDirectory(root, "team-resources", 0o077);
  const file = join(dir, "claims.sqlite");
  for (const suffix of ["", "-journal", "-wal", "-shm"]) privateFile(file + suffix);
  closeSync(openSync(file, "a", 0o600));
  return file;
}

function transaction<T>(change: (db: DatabaseSync) => T) {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(lockFile());
    db.exec(`PRAGMA busy_timeout=1500;
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS claims (
        owner TEXT PRIMARY KEY, project TEXT NOT NULL, execution TEXT NOT NULL,
        generation INTEGER NOT NULL, mode TEXT NOT NULL, expires INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS by_project ON claims(project);
      CREATE TABLE IF NOT EXISTS transfers (owner TEXT PRIMARY KEY, digest TEXT NOT NULL, token TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS heads (project TEXT PRIMARY KEY, revision TEXT NOT NULL);`);
    db.prepare("DELETE FROM claims WHERE expires<=?").run(Date.now());
    const result = change(db);
    db.exec("COMMIT");
    return result;
  } catch (error) {
    if (error instanceof TeamError) throw error;
    throw new TeamError("team_resource_unavailable", 409);
  } finally {
    db?.close();
  }
}

function revision(db: DatabaseSync, project: string) {
  const head = db.prepare("SELECT revision FROM heads WHERE project=?").get(project);
  return hash(project, String(head?.revision ?? ""));
}

function reserve(db: DatabaseSync, claim: Claim, resource: TeamResource, expires: number) {
  const { project, owner, execution, generation } = claim;
  const held = db.prepare(`SELECT 1 FROM claims WHERE project=? AND owner<>?
    AND (mode='write' OR ?='write') LIMIT 1`).get(project, owner, resource.mode);
  if (held) throw new TeamError("team_resource_busy", 409);
  const current = revision(db, project);
  if (resource.revision && resource.revision !== current) throw new TeamError("team_merge_conflict", 409);
  resource.revision = current;
  const prior = db.prepare("SELECT * FROM claims WHERE owner=?").get(owner);
  if (prior && (prior.project !== project || Number(prior.generation) > generation)) conflict();
  db.prepare("INSERT OR REPLACE INTO claims VALUES(?,?,?,?,?,?)").run(owner, project, execution, generation, resource.mode, expires);
}

function transfer(db: DatabaseSync, owner: string, digest: string) {
  db.prepare("INSERT OR IGNORE INTO transfers VALUES(?,?,hex(randomblob(16)))").run(owner, digest);
  const row = db.prepare("SELECT digest, token FROM transfers WHERE owner=?").get(owner);
  if (row?.digest !== digest || typeof row.token !== "string") conflict();
  return row.token;
}

function guardCancellation(task: Task, dataDir: string, action: string) {
  if (action !== "cancel" || !task.assignment?.target) return;
  transaction(db => {
    const owner = hash(directoryId(dataDir), task.id);
    if (db.prepare("SELECT 1 FROM transfers WHERE owner=?").get(owner)) {
      throw new TeamError("team_merge_unconfirmed", 409);
    }
  });
}

/** 先持久化接收身份，重启后只有同一请求能取回暂存凭据。 */
export function reserveProject(task: Task, dataDir: string, receipt: TeamReceipt) {
  const order = task.assignment!, terms = order.proposal;
  const action = receipt.action;
  guardCancellation(task, dataDir, action);
  const resource = terms?.resource;
  if (receipt.late || !terms || !resource || ["cancel", "reject"].includes(action)) return;
  if (resource.isolated && action !== "receive" && action !== "propose") return;
  return transaction(db => {
    const project = directoryId(task.cwd);
    if (action === "propose") {
      resource.revision = revision(db, project);
      return;
    }
    if (!order.execution) return;
    const { id: execution, generation } = order.execution;
    const owner = hash(directoryId(dataDir), task.id);
    reserve(db, { project, owner, execution, generation }, resource, terms.expiresAt);
    if (order.target && action === "receive") return transfer(db, owner, receipt.digest);
  });
}

function finishTransfer(db: DatabaseSync, owner: string, task: Task, action: string) {
  const row = db.prepare("SELECT token FROM transfers WHERE owner=?").get(owner);
  if (!row || !task.assignment?.target || typeof row.token !== "string") return;
  if (action === "receive") finishCopy(task.cwd, task.assignment.target, row.token);
  db.prepare("DELETE FROM transfers WHERE owner=?").run(owner);
}

/** 只在权威终态持久化后释放，原回执重试可补齐掉电间隙。 */
export function releaseProject(task: Task, dataDir: string, action: string) {
  const order = task.assignment!, resource = order.proposal?.resource;
  if (!resource || !["cancel", "reject", "receive", "abortMerge"].includes(action)) return;
  transaction(db => {
    const owner = hash(directoryId(dataDir), task.id);
    finishTransfer(db, owner, task, action);
    const held = db.prepare("SELECT * FROM claims WHERE owner=?").get(owner);
    if (!held) return;
    if (action === "receive" && order.status === "completed" && resource.mode === "write") {
      if (held.execution !== order.execution?.id || held.generation !== order.execution?.generation) conflict();
      db.prepare("INSERT OR REPLACE INTO heads VALUES (?,?)").run(held.project, hash(String(held.execution)));
    }
    db.prepare("DELETE FROM claims WHERE owner=?").run(owner);
  });
}
