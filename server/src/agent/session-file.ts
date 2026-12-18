/* 在注册桌面会话前保存 Pi 会话身份，使首次认证失败后仍可恢复同一会话。
 * Created on 2026-10-28
 * @author: https://github.com/Linmoqian
 */
import { statSync, writeFileSync } from "node:fs";
import { SessionManager } from "./sdk.js";

/** 只创建尚未落盘的 SDK 快照；已有文件不覆盖，读写失败原样上抛。 */
export function persistSessionIdentity(manager: ReturnType<typeof SessionManager.create>): void {
  const file = manager.getSessionFile(), header = manager.getHeader();
  if (!file || !header) return;
  try { statSync(file); return; }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  const content = [header, ...manager.getEntries()].map((entry) => JSON.stringify(entry)).join("\n") + "\n";
  writeFileSync(file, content, { encoding: "utf8", flag: "wx" });
  // 通过 SDK 的公开入口标记文件已持久化，避免后续首条消息再次以 wx 创建文件。
  manager.setSessionFile(file);
}
