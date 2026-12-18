// 以任务和请求标识去重本机命令，跨进程保留首次提交身份。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { beginActivity, finishActivity, type Activity } from "../activity.js";
import { createHash } from "node:crypto";
import type { RuntimeCheckpoints } from "./checkpoints.js";
import { currentGeneration } from "./owner.js";

/** 首次调用持久化提交身份。服务换代时仍在途的请求只报告未知，不能再次提交。 */
export function reserveCommand(store: RuntimeCheckpoints, taskId: string, key: string, input: object) {
  const digest = createHash("sha256").update(JSON.stringify(input, ordered)).digest("hex");
  return store.transaction(db => {
    db.exec(`CREATE TABLE IF NOT EXISTS runtime_command(
      task_id TEXT NOT NULL REFERENCES runtime_task(id), key TEXT NOT NULL,
      generation INTEGER NOT NULL, activity TEXT NOT NULL, PRIMARY KEY(task_id,key)
    )`);
    const row = db.prepare("SELECT generation,activity FROM runtime_command WHERE task_id=? AND key=?").get(taskId, key);
    if (row) {
      const activity: Activity & { digest: string } = JSON.parse(String(row.activity));
      if (activity.digest !== digest) return null;
      if (activity.status === "running" && row.generation !== currentGeneration()) activity.status = "unknown";
      return { duplicate: true, activity };
    }
    const activity = { ...beginActivity("agent", key), digest };
    db.prepare("INSERT INTO runtime_command VALUES(?,?,?,?)").run(taskId, key, currentGeneration(), JSON.stringify(activity));
    return { duplicate: false, activity };
  });
}

function ordered(_: string, value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
}

/** 只保存提交回执，不把命令正文或模型回复放入重投记录。 */
export function settleCommand(store: RuntimeCheckpoints, taskId: string, activity: Activity, status: "succeeded" | "failed" | "unknown") {
  const settled = finishActivity(activity, status);
  store.transaction(db => {
    db.prepare("UPDATE runtime_command SET activity=? WHERE task_id=? AND key=? AND generation=?")
      .run(JSON.stringify(settled), taskId, activity.key, currentGeneration());
  });
}
