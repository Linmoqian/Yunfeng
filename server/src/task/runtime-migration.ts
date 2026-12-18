// 只在明确指定的副本上离线执行迁移，返回可供本机运维核对的摘要。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { inspectCopy, MigrationError, verifyCopy } from "../runtime/storage/migration-scan.js";
import { applyMigration } from "../runtime/storage/migration.js";
import { backup } from "../runtime/storage/backup.js";
import { claimDirectory } from "../runtime/storage/owner.js";

function option(args: string[], key: string) {
  const index = args.indexOf(key);
  if (index >= 0 && args.lastIndexOf(key) === index) return args[index + 1];
}

function run(dataDir: string, args: string[]) {
  verifyCopy(dataDir, option(args, "--migration-dir"));
  claimDirectory(dataDir);
  const action = option(args, "--runtime-migration");
  const expected = option(args, "--expect");
  const scan = inspectCopy(dataDir, action === "rollback" ? expected : undefined);
  if (action === "preview") return { phase: action, digest: scan.digest, items: scan.items };
  if (expected !== scan.digest) throw new MigrationError("source_changed");
  if (!scan.records.length) throw new MigrationError("nothing_to_import");
  if (action === "backup") return backup(dataDir, scan);
  if (action && ["import", "compare", "switch", "rollback"].includes(action)) return applyMigration(dataDir, scan, action);
  throw new MigrationError("invalid_action");
}

export async function runMigration(dataDir: string, args: string[]): Promise<boolean> {
  if (!args.includes("--runtime-migration")) return false;
  let report: unknown;
  try {
    report = run(dataDir, args);
  } catch (error) {
    const busy = error instanceof Error && error.message === "数据目录已由其他服务接管";
    const code = error instanceof MigrationError ? error.message : busy ? "directory_owned" : "migration_failed";
    report = { error: code };
    process.exitCode = 1;
  }
  await new Promise<void>(resolve => process.stdout.write(JSON.stringify(report) + "\n", () => resolve()));
  return true;
}
