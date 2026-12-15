// 按设备站、程序和任务隔离本机委托记录。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type Instance = { nodeId: string; memberId: string };

export class StationLedger {
  private readonly file: string;

  constructor(home: string) {
    this.file = join(home, "station.sqlite");
    this.use(db => {
      const version = db.prepare("PRAGMA user_version").get()?.user_version;
      if (version !== 0 && version !== 1) throw new Error("STATION_VERSION");
      db.exec(`CREATE TABLE IF NOT EXISTS delegation (
        id TEXT PRIMARY KEY, node TEXT NOT NULL, member TEXT NOT NULL, task TEXT NOT NULL,
        scope TEXT NOT NULL, expires INTEGER NOT NULL, remaining INTEGER NOT NULL CHECK(remaining >= 0),
        revoked INTEGER, created INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS delegation_instance ON delegation(node, member, created);
      PRAGMA user_version=1;`);
    });
    chmodSync(this.file, 0o600);
  }

  private use<T>(action: (db: DatabaseSync) => T): T {
    const db = new DatabaseSync(this.file);
    try {
      db.exec("PRAGMA busy_timeout=1000");
      return action(db);
    } finally { db.close(); }
  }

  /** 仅返回管理所需的摘要，不复制发送模板和构建内容。 */
  delegations({ nodeId, memberId }: Instance) {
    return this.use(db => db.prepare(`SELECT id, task AS taskId, expires AS expiresAt,
      remaining, revoked AS revokedAt FROM delegation WHERE node=? AND member=? ORDER BY created DESC, id LIMIT 100`)
      .all(nodeId, memberId));
  }
}
