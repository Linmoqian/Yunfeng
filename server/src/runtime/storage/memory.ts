// 记忆插件私有的分区索引，只有通过访问检查的记录进入匹配。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import {
  fingerprint, MemoryDenied, permitMethod, related, replacement, revise, type MemoryAccess,
  type Note, selectNotes, sharedMethod, topicHash,
} from "../memory.js";

function owned(db: DatabaseSync, access: MemoryAccess, id: string, expectedVersion: unknown) {
  const row = db.prepare(`SELECT partition,note FROM notes WHERE id=? AND author=?
    AND json_extract(note,'$.status')<>'deleted'`).get(id, access.writer);
  if (!row || !Object.values(access.keys).includes(String(row.partition))) throw new MemoryDenied(403);
  const note = JSON.parse(String(row.note)) as Note;
  if (note.version !== expectedVersion) throw new MemoryDenied(409);
  return note;
}

function methods(db: DatabaseSync, project?: string) {
  if (!project) return [];
  const rows = db.prepare(`SELECT g.id,g.version,g.expires_at,json_extract(n.note,'$.steps') AS steps
    FROM grants g JOIN notes n ON g.source=n.id
    WHERE g.target=? AND g.expires_at>? AND g.version=json_extract(n.note,'$.version')
      AND json_extract(n.note,'$.status')='human_confirmed'
      AND NOT EXISTS(SELECT 1 FROM notes p WHERE p.partition=n.partition AND p.topic=n.topic AND p.id<>n.id
        AND json_extract(p.note,'$.status')='human_confirmed'
        AND coalesce(json_extract(p.note,'$.expiresAt'),'9999')>?)`);
  const now = new Date().toISOString();
  return rows.all(project, now, now).map(row =>
    sharedMethod(String(row.id), Number(row.version), String(row.expires_at), JSON.parse(String(row.steps))));
}

export class ScopedMemoryStore {
  constructor(private readonly file: string) {}

  private use<T>(work: (db: DatabaseSync) => T): T {
    const db = new DatabaseSync(this.file);
    try {
      db.exec(`PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS notes(
        id TEXT PRIMARY KEY, partition TEXT NOT NULL, author TEXT NOT NULL, note TEXT NOT NULL,
        topic TEXT NOT NULL, fingerprint TEXT NOT NULL, UNIQUE(partition,fingerprint)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS notes_by_scope ON notes(partition,topic);
      CREATE TABLE IF NOT EXISTS grants(
        id TEXT PRIMARY KEY, source TEXT NOT NULL REFERENCES notes(id), target TEXT NOT NULL,
        purpose TEXT NOT NULL CHECK(purpose='method'), version INTEGER NOT NULL, expires_at TEXT NOT NULL,
        UNIQUE(target,source)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS notes_expiring ON notes(author,partition,json_extract(note,'$.expiresAt'))
        WHERE json_extract(note,'$.status') NOT IN ('deleted','retired');
      CREATE TRIGGER IF NOT EXISTS revoke_expired_grants AFTER UPDATE OF note ON notes
        WHEN json_extract(NEW.note,'$.status') IN ('retired','deleted')
        BEGIN DELETE FROM grants WHERE source=NEW.id; END;`);
      return work(db);
    } finally { db.close(); }
  }

  add(access: MemoryAccess, note: Note) {
    return this.use(db => {
      const insert = db.prepare("INSERT INTO notes(id,partition,author,note,topic,fingerprint) VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING");
      const result = insert.run(note.id, access.keys[note.scope]!, access.writer, JSON.stringify(note), topicHash(note), fingerprint(access, note));
      if (!result.changes) throw new MemoryDenied(409);
      return note;
    });
  }

  change(access: MemoryAccess, id: string, expectedVersion: unknown, action: "confirm" | "archive" | "forget") {
    return this.use(db => {
      const note = owned(db, access, id, expectedVersion);
      const updated = revise(note, action);
      db.prepare("UPDATE notes SET note=? WHERE id=?").run(JSON.stringify(updated), id);
      return updated;
    });
  }

  link(access: MemoryAccess, id: string, version: unknown, targetId: string) {
    return this.use(db => {
      const source = owned(db, access, id, version);
      const row = db.prepare(`SELECT note FROM notes WHERE id=? AND partition=?
        AND json_extract(note,'$.status') NOT IN ('retired','deleted')`).get(targetId, access.keys[source.scope]!);
      if (!row || source.scope === "global") throw new MemoryDenied(403);
      const note = related(source, JSON.parse(String(row.note)) as Note, access.taskId);
      db.prepare("UPDATE notes SET note=? WHERE id=?").run(JSON.stringify(note), id);
      return note;
    });
  }

  verify(access: MemoryAccess, id: string, version: unknown, proof: NonNullable<Note["evidence"]>) {
    return this.use(db => {
      const note = owned(db, access, id, version);
      if (note.source !== access.taskId || note.status !== "supported" || !proof.passed) throw new MemoryDenied(409);
      if (note.evidence?.jobId !== proof.jobId || note.evidence.receipt !== proof.receipt) throw new MemoryDenied(409);
      note.version++;
      note.status = "verified";
      db.prepare("UPDATE notes SET note=? WHERE id=?").run(JSON.stringify(note), id);
      return note;
    });
  }

  resolve(access: MemoryAccess, choice: string, version: unknown, replaces: string, priorVersion: unknown) {
    return this.use(db => {
      db.exec("BEGIN IMMEDIATE");
      const next = owned(db, access, choice, version);
      const prior = owned(db, access, replaces, priorVersion);
      const updated = replacement(next, prior);
      const write = db.prepare("UPDATE notes SET note=? WHERE id=?");
      write.run(JSON.stringify(updated), next.id);
      write.run(JSON.stringify({ ...prior, status: "retired", version: prior.version + 1, replacedBy: next.id }), prior.id);
      db.exec("COMMIT");
      return updated;
    });
  }

  share(access: MemoryAccess, id: string, expectedVersion: unknown, target: string, expiresAt: string) {
    return this.use(db => {
      const note = owned(db, access, id, expectedVersion);
      permitMethod(note, expiresAt);
      const grant = db.prepare(`INSERT INTO grants(id,source,target,purpose,version,expires_at)
        VALUES(?,?,?,'method',?,?) ON CONFLICT(target,source)
        DO UPDATE SET version=excluded.version,expires_at=excluded.expires_at RETURNING id`)
        .get(randomUUID(), id, target, note.version, expiresAt);
      return { id: String(grant!.id), purpose: "method", version: note.version, expiresAt };
    });
  }

  /** 仅访问本作者已到期的条目，一批完成即让出 Server，不在事务中等待。 */
  compact(access: MemoryAccess, busy: () => boolean) {
    const done = { processed: 0, deferred: false, more: false };
    if (!existsSync(this.file)) return done;
    return this.use(db => {
      const keys = Object.values(access.keys);
      const sql = `SELECT note FROM notes WHERE author=? AND partition IN (${keys.map(() => "?").join(",")})
        AND json_extract(note,'$.status') NOT IN ('deleted','retired')
        AND json_extract(note,'$.expiresAt')<=? LIMIT 9`;
      const rows = db.prepare(sql).all(access.writer, ...keys, new Date().toISOString());
      if (!rows.length) return done;
      if (busy()) return { processed: 0, deferred: true };
      db.exec("BEGIN IMMEDIATE");
      const update = db.prepare("UPDATE notes SET note=? WHERE id=?");
      for (const row of rows.slice(0, 8)) {
        const note = JSON.parse(String(row.note)) as Note;
        update.run(JSON.stringify(revise(note, "archive")), note.id);
      }
      db.exec("COMMIT");
      return { processed: Math.min(rows.length, 8), deferred: false, more: rows.length > 8 };
    });
  }

  search(access: MemoryAccess, query: string, purpose: unknown): Note[] {
    if (!existsSync(this.file)) return selectNotes([], query, purpose);
    return this.use(db => {
      const keys = Object.values(access.keys);
      const sql = `SELECT note FROM notes WHERE partition IN (${keys.map(() => "?").join(",")})
        AND json_extract(note,'$.status') NOT IN ('retired','deleted')
        AND (partition<>'global' OR author=? OR json_extract(note,'$.status')='human_confirmed') ORDER BY rowid DESC`;
      const notes = db.prepare(sql).all(...keys, access.writer).map(row => JSON.parse(String(row.note)) as Note);
      return selectNotes([...notes, ...methods(db, access.keys.project)], query, purpose);
    });
  }
}
