// 按移动端公开契约限制路由与操作，禁止用任务子路径或通配模式取得本机权限。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
const routes: Record<string, RegExp[]> = {
  GET: [
    /^\/api\/health$/,
    /^\/api\/tasks(?:\/[^/]+(?:\/(?:conversation|events|interventions))?)?$/,
    /^\/api\/sessions\/[^/]+(?:\/context)?$/,
    /^\/api\/models$/,
  ],
  POST: [/^\/api\/tasks(?:\/[^/]+\/(?:commands|interventions\/[^/]+))?$/],
  PATCH: [/^\/api\/tasks\/[^/]+$/],
};

const commands = new Set(["prompt", "steer", "followUp", "retry", "abort", "setModel", "complete", "reopen", "archive", "getQueue"]);

export function mobilePath(path: string, method: string, allowAll: boolean) {
  if (!path.startsWith("/api/")) return false;
  if (routes[method]?.some(match => match.test(path))) return true;
  return allowAll && method === "GET" && path.startsWith("/api/files/");
}

function validate(body: Buffer, path: string) {
  const input = JSON.parse(body.toString("utf8"));
  if (!input || typeof input !== "object" || Array.isArray(input)) return false;
  if (path === "/api/tasks") return Object.keys(input).every(key => ["cwd", "message", "model"].includes(key));
  return commands.has(input.type) && !("jobReview" in input);
}

export function mobileBody(path: string, body: Buffer) {
  if (path !== "/api/tasks" && !/^\/api\/tasks\/[^/]+\/commands$/.test(path)) return true;
  try { return validate(body, path); }
  catch { return false; }
}
