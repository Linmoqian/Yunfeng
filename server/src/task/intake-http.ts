// 任务列表、交办和项目工作流入口共用宿主授权后的请求。
// Created on 2026-12-18
// @author: https://github.com/Linmoqian
import type { IncomingMessage } from "node:http";
import { handleWorkflow } from "../taskboard/workflow-routes.js";
import { MCP_TASK_SUBMISSION_PATH, mcpSubmissionGrant } from "./mcp-submission.js";
import { submitTask } from "./runtime-http.js";
import { handleMcpTaskSubmit, handleTaskImport, handleTasksGet } from "./task-routes.js";

export function taskIntake(signed: boolean, read: (req: IncomingMessage) => Promise<Record<string, unknown>>) {
  const grant = mcpSubmissionGrant(process.env);
  // 宿主保留授权摘要，工具子进程不能继承原始凭据。
  delete process.env.YUNFENG_MCP_SUBMIT_TOKEN;
  return async (req: IncomingMessage, pathname: string, route: string, query: URLSearchParams) => {
    const { method = "GET" } = req;
    if (pathname === MCP_TASK_SUBMISSION_PATH) return handleMcpTaskSubmit(req, grant);
    const workflow = route.match(/^\/taskboard\/projects\/([^/]+)\/workflow$/);
    if (workflow && ["GET", "PUT"].includes(method)) {
      return handleWorkflow(decodeURIComponent(workflow[1]), method, method === "PUT" ? await read(req) : {});
    }
    if (method === "GET") return route === "/tasks" ? handleTasksGet(query) : undefined;
    if (method !== "POST") return;
    if (route === "/tasks") return submitTask(await read(req), req.headers.origin, signed);
    if (route === "/tasks/import-session") return handleTaskImport(await read(req));
  };
}
