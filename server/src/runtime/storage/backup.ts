// 按内容摘要保留迁移涉及的旧格式原件，重复操作只校验已存在的副本。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { dirname, join } from "node:path";
import { lstatSync, mkdirSync, mkdtempSync, renameSync, writeFileSync } from "node:fs";
import { checksum, type Inspection, MigrationError, original } from "./migration-scan.js";

function directory(path: string) {
  if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) throw new MigrationError("backup_invalid");
}

export function verifyBackup(dataDir: string, scan: Inspection) {
  const base = join(dataDir, "migration-backups");
  const copy = join(base, scan.digest.slice(7));
  directory(base);
  directory(copy);
  for (const source of scan.sources) {
    const bytes = original(copy, source.name);
    if (!bytes || checksum(bytes) !== source.hash) throw new MigrationError("backup_invalid");
  }
}

export function backup(dataDir: string, scan: Inspection) {
  const base = join(dataDir, "migration-backups");
  if (!lstatSync(base, { throwIfNoEntry: false })) mkdirSync(base, { mode: 0o700 });
  directory(base);
  const target = join(base, scan.digest.slice(7));
  if (!lstatSync(target, { throwIfNoEntry: false })) {
    const pending = mkdtempSync(join(base, "pending-"));
    for (const source of scan.sources) {
      const bytes = original(dataDir, source.name);
      if (!bytes || checksum(bytes) !== source.hash) throw new MigrationError("source_changed");
      const file = join(pending, source.name);
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      writeFileSync(file, bytes, { mode: 0o600, flag: "wx", flush: true });
    }
    renameSync(pending, target);
  }
  verifyBackup(dataDir, scan);
  return { phase: "backed_up", digest: scan.digest, files: scan.sources.length };
}
