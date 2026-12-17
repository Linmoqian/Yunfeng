// 运行服务独占本地数据目录，进程异常退出时由操作系统释放文件锁。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

let generation = 0;

/** 返回本进程已取得的代次，未运行后台调度服务时返回 0。 */
export function currentGeneration(): number {
  return generation;
}

/** 在读取业务状态前抢占目录。竞争失败直接中止启动，其他存储故障原样上报。 */
export function claimDirectory(directory: string): void {
  mkdirSync(directory, { recursive: true });
  const db = new DatabaseSync(join(directory, "runtime-owner.sqlite"));
  try {
    // 仅保留这条连接的排他文件锁，业务数据库和异步工作均不占用此事务。
    db.exec(`PRAGMA locking_mode=EXCLUSIVE;
      BEGIN EXCLUSIVE;
      CREATE TABLE IF NOT EXISTS runtime_owner (
        id INTEGER PRIMARY KEY CHECK(id=1),
        generation INTEGER NOT NULL CHECK(generation BETWEEN 1 AND 9007199254740991)
      );
      INSERT INTO runtime_owner VALUES (1,1)
      ON CONFLICT(id) DO UPDATE SET generation=generation+1;
      COMMIT;`);
    generation = Number(db.prepare("SELECT generation FROM runtime_owner WHERE id=1").get()?.generation);
    process.once("exit", () => db.close());
  } catch (error) {
    db.close();
    if (error instanceof Error && "errcode" in error && error.errcode === 5) {
      throw new Error("数据目录已由其他服务接管");
    }
    throw error;
  }
}
