// 以任务版本和服务代次保护 SQLite 检查点及可重放事件。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { nextProgress, type RuntimeProgress } from "../progress.js";
import { supportedRuntimeVersion } from "./migration-version.js";
import { currentGeneration } from "./owner.js";
import { persistBudget } from "./budget.js";

type Persisted = Parameters<typeof nextProgress>[0] & {
  id: string;
  updatedAt: string;
  lastEventSeq: number;
};

interface RecordEvent {
  taskId: string;
  seq: number;
}

function insertEvent(db: DatabaseSync, event: RecordEvent) {
  db.prepare("INSERT INTO runtime_event(task_id,seq,payload) VALUES(?,?,?)")
    .run(event.taskId, event.seq, JSON.stringify(event));
}

/** 每个数据目录一份权威检查点。短事务内不等待模型、文件和网络。 */
export class RuntimeCheckpoints {
  private readonly file: string;
  private readonly writer?: DatabaseSync;
  private readonly generation = currentGeneration();

  constructor(directory: string) {
    this.file = join(directory, "runtime.sqlite");
    this.use(db => {
      if (!supportedRuntimeVersion(db)) {
        throw Error("运行时数据库版本较新，请使用兼容服务");
      }
      db.exec(`BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS runtime_task (
          id TEXT PRIMARY KEY, version INTEGER NOT NULL, generation INTEGER NOT NULL,
          seq INTEGER NOT NULL, snapshot TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS runtime_event (
          task_id TEXT NOT NULL REFERENCES runtime_task(id), seq INTEGER NOT NULL,
          payload TEXT NOT NULL, PRIMARY KEY (task_id,seq)
        );
        CREATE TABLE IF NOT EXISTS runtime_writer (id INTEGER PRIMARY KEY, generation INTEGER NOT NULL);`);
      if (db.prepare("PRAGMA user_version").get()?.user_version === 0) db.exec("PRAGMA user_version=1");
      const claimed = db.prepare(`INSERT INTO runtime_writer VALUES(1,?)
        ON CONFLICT(id) DO UPDATE SET generation=excluded.generation
        WHERE generation<=excluded.generation`).run(this.generation);
      if (!claimed.changes) throw Error("当前服务未取得运行时写入权");
      db.exec("COMMIT");
    });
    chmodSync(this.file, 0o600);
    if (this.generation) {
      // 仅持目录写权的服务复用连接。脱离服务的旧调用仍按操作释放文件。
      const db = this.open();
      db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;");
      this.writer = db;
      process.once("exit", () => db.close());
    }
  }

  private open() {
    const db = new DatabaseSync(this.file);
    db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=1000;");
    return db;
  }

  private use<T>(read: (db: DatabaseSync) => T): T {
    const db = this.writer ?? this.open();
    try {
      return read(db);
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw error;
    } finally {
      if (!this.writer) db.close();
    }
  }

  /** 以当前代次执行同步写入，失败立即回滚，禁止回调跨越异步边界。 */
  transaction<T>(write: (db: DatabaseSync) => T): T {
    return this.use(db => {
      db.exec("BEGIN IMMEDIATE");
      const owner = db.prepare("SELECT generation FROM runtime_writer WHERE id=1").get();
      if (owner?.generation !== this.generation) throw Error("服务所有权已变更");
      const result = write(db);
      db.exec("COMMIT");
      return result;
    });
  }

  load() {
    return this.use(db => db.prepare("SELECT id,snapshot,seq FROM runtime_task").all());
  }

  save(state: Persisted, prior: RuntimeProgress) {
    const runtime = nextProgress(state, prior, this.generation);
    const event = {
      id: randomUUID(), taskId: state.id, seq: state.lastEventSeq + 1,
      occurredAt: state.updatedAt, type: "runtime_checkpoint" as const, data: runtime,
    };
    const encoded = JSON.stringify({ ...state, runtime, lastEventSeq: event.seq });
    this.transaction(db => {
      const result = db.prepare(`INSERT INTO runtime_task(id,version,generation,seq,snapshot) VALUES(?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET version=excluded.version, generation=excluded.generation,
        seq=excluded.seq, snapshot=excluded.snapshot WHERE version=? AND seq=?`)
        .run(state.id, runtime.version, runtime.generation, event.seq, encoded, prior.version, state.lastEventSeq);
      if (!result.changes) throw Error("检查点已变化，需刷新任务");
      persistBudget(db, state, runtime);
      insertEvent(db, event);
    });
    return event;
  }

  append(event: RecordEvent) {
    this.transaction(db => {
      const changed = db.prepare("UPDATE runtime_task SET seq=? WHERE id=? AND seq=?")
        .run(event.seq, event.taskId, event.seq - 1);
      if (!changed.changes) throw Error("任务事件游标已变化");
      insertEvent(db, event);
    });
  }

  events(taskId: string, after: number) {
    return this.use(db => db.prepare("SELECT payload FROM runtime_event WHERE task_id=? AND seq>? ORDER BY seq")
      .all(taskId, after).map(row => String(row.payload)));
  }
}
