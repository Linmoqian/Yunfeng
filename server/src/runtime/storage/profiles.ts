// 使用运行时短事务持久化本机主体与其所属项目。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import type { DatabaseSync } from "node:sqlite";
import type { RuntimeCheckpoints } from "./checkpoints.js";
import type { AgentProfile } from "../profiles.js";

function ensureSchema(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS runtime_agent(
    id TEXT PRIMARY KEY, project TEXT NOT NULL, profile TEXT NOT NULL)`);
}

export function registerProfile(store: RuntimeCheckpoints, project: string, agent: AgentProfile) {
  return store.transaction(db => {
    ensureSchema(db);
    db.prepare("INSERT INTO runtime_agent(id,project,profile) VALUES(?,?,?)")
      .run(agent.id, project, JSON.stringify(agent));
    return agent;
  });
}

export function listProfiles(store: RuntimeCheckpoints, project?: string): AgentProfile[] {
  return store.transaction(db => {
    ensureSchema(db);
    const rows = project
      ? db.prepare("SELECT profile FROM runtime_agent WHERE project=? ORDER BY id").all(project)
      : db.prepare("SELECT profile FROM runtime_agent ORDER BY id").all();
    return rows.map(row => JSON.parse(String(row.profile)));
  });
}

/** 不向调用方暴露项目路径，查询只返回是否有对应主体。 */
export function registeredAgent(store: RuntimeCheckpoints, agentId: string, project: string) {
  return store.transaction(db => {
    ensureSchema(db);
    return Boolean(db.prepare("SELECT id FROM runtime_agent WHERE id=? AND project=?").get(agentId, project));
  });
}

/** 进程内调用同样核对项目归属，防止绕过 HTTP 入口冒用其他主体。 */
export function projectAgent(store: RuntimeCheckpoints, id: unknown, project: string): string | undefined {
  if (id === undefined || id === "local") return;
  if (typeof id !== "string" || !registeredAgent(store, id, project)) throw Error("当前项目无法使用此主体");
  return id;
}
