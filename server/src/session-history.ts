/* 只读会话快照：优先读取已存在的运行时，缺失文件不隐式创建新会话。
 * Created on 2026-10-28
 * @author: https://github.com/Linmoqian
 */
import { statSync } from "node:fs";
import { SessionManager } from "./agent/sdk.js";
import { getRpcSession } from "./rpc-manager.js";
import { resolveSessionPath } from "./session-reader.js";

export async function readSessionHistory(sessionId: string): Promise<ReturnType<typeof SessionManager.create> | null> {
  const active = getRpcSession(sessionId);
  if (active?.isAlive()) return active.inner.sessionManager;
  const file = await resolveSessionPath(sessionId);
  if (!file) return null;
  try {
    const stat = statSync(file);
    if (!stat.isFile() || stat.size === 0) throw new Error("会话历史文件无效，请检查会话存储。");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const manager = SessionManager.open(file);
  if (manager.getSessionId() !== sessionId) throw new Error("会话历史身份不匹配，请重新读取会话列表。");
  return manager;
}
