// Yunfeng Server 入口：HTTP + SSE 服务（Node 单进程，进程内嵌 pi SDK）。
// 对外提供任务与兼容会话 API；仅监听 127.0.0.1。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { HardwareHost } from "./hardware/host.js";
import { HardwareAdmin } from "./hardware/admin.js";
import {
  handleAgentCommand,
  handleAgentEvents,
  handleAgentGet,
  handleAgentNew,
  handleCwdBrowse,
  handleCwdValidate,
  handleDefaultCwd,
  handleFilesGet,
  handleGitDiff,
  handleGitStatus,
  handleHome,
  handleModelsConfigGet,
  handleModelsConfigPut,
  handleModelsGet,
  handleProjectTrustGet,
  handleProjectTrustPost,
  handleRunningEvents,
  handleSessionContext,
  handleSessionDelete,
  handleSessionGet,
  handleSessionPatch,
  handleSessionsList,
  handleSessionState,
  handleSessionThinking,
  handleSkillsGet,
  json,
  jsonError,
  type RouteResult,
} from "./routes.js";
import { destroyAllSessions } from "./rpc-manager.js";
import { isLocalProviderOrigin, providerRoute } from "./agent/provider-routes.js";
import {
  handleTaskCapabilities,
  handleTaskCommands,
  handleResearchGraph,
  handleTaskConversation,
  handleTaskEvents, handleTaskEventsGlobal,
  handleTaskGet, handleTaskGit, handleTaskGitCommit, handleTaskGitDiff, handleTaskGitPush,
  handleTaskInterventionResolve, handleTaskInterventions,
  handleTaskPatch,
} from "./task/task-routes.js";
import { handleBio } from "./research/bio/route.js";
import { getTaskContext } from "./task/task-context.js";
import { getYunfengDataDir } from "./task/task-store.js";
import { acceptsLocalOrigin, guardedWrite, runtimeRequest } from "./task/runtime-http.js";
import { userService } from "./task/runtime-service.js";
import { runMigration } from "./task/runtime-migration.js";
import { claimDirectory, currentGeneration } from "./runtime/storage/owner.js";
import { taskIntake } from "./task/intake-http.js";
import { getPluginRegistry } from "./plugin/instance.js";
import type { CollectedRoute } from "./plugin/registry.js";
import type { RouteContext } from "./plugin/types.js";
import { closeWorkflows, recoverWorkflows } from "./task/personal-workflow.js";
import { recoverBranches } from "./task/runtime-branches.js";
import { getResearchService } from "./research/service.js";
import { configureHardwareAgent } from "./hardware/agent-run.js";

interface CliArgs {
  port: number;
  hardwareBin?: string;
  stationHome?: string;
  readStation?: string;
  agentStation?: string;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { port: 8000 };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--port") args.port = Number(argv[++i] ?? 8000);
    if (a === "--hardware-bin") args.hardwareBin = argv[++i];
    if (a === "--station-home") args.stationHome = argv[++i];
    if (a === "--read-station") args.readStation = argv[++i];
    if (a === "--agent-station") args.agentStation = argv[++i];
  }
  return args;
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

/** 记录活动 SSE 连接，进程退出/重启时关闭。 */
const activeSse = new Set<() => void>();

function sendResult(res: ServerResponse, result: RouteResult): void {
  res.writeHead(result.status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    ...(result.headers ?? {}),
  });
  if (result.stream) {
    let closed = false;
    let streamCleanup: (() => void) | undefined;
    const write = (chunk: string): void => {
      if (!closed && !res.writableEnded) res.write(chunk);
    };
    const finish = (): void => {
      if (closed) return;
      closed = true;
      try { streamCleanup?.(); } catch { /* ignore */ }
      try { res.end(); } catch { /* ignore */ }
      activeSse.delete(finish);
    };
    activeSse.add(finish);
    res.on("close", finish);
    const returned = result.stream(write, finish);
    if (typeof returned === "function") streamCleanup = returned;
    return;
  }
  res.end(JSON.stringify(result.body ?? null));
}

const argv = process.argv.slice(2);
if (await runMigration(getYunfengDataDir(), argv)) process.exit(process.exitCode ?? 0);
const args = parseArgs(argv);
if (!args.stationHome) claimDirectory(getYunfengDataDir());
const service = userService(argv, getYunfengDataDir());

/** 插件贡献的 HTTP 路由（模块级收集一次；路由是静态的）。 */
const pluginRoutes = getPluginRegistry().collectRoutes();

/** 匹配插件路由：支持精确路径与单段 :id 参数。 */
function matchPluginRoute(candidates: CollectedRoute[], method: string, path: string): CollectedRoute | undefined {
  for (const candidate of candidates) {
    if (candidate.method !== method) continue;
    if (candidate.path === path) return candidate;
    const templateSegs = candidate.path.split("/").filter(Boolean);
    const pathSegs = path.split("/").filter(Boolean);
    if (templateSegs.length !== pathSegs.length) continue;
    let matched = true;
    for (let i = 0; i < templateSegs.length; i += 1) {
      const seg = templateSegs[i];
      if (seg.startsWith(":")) continue;
      if (seg !== pathSegs[i]) {
        matched = false;
        break;
      }
    }
    if (matched) return candidate;
  }
  return undefined;
}

const intake = taskIntake(service.signed, readJsonBody);
const server = createServer(async (input, res) => {
  const req = await service.authorize(input, res, shutdown);
  if (!req) return;
  const { pathname, searchParams: query } = new URL(req.url ?? "/", "http://127.0.0.1");
  const route = pathname.replace(/^\/api(?=\/)/, "");
  const method = req.method ?? "GET";

  if (args.stationHome && !route.startsWith("/hardware/") && route !== "/health") return sendResult(res, jsonError("Not found", 404));
  try {
    if (route === "/providers" || route.startsWith("/providers/")) {
      if (!isLocalProviderOrigin(req.headers.origin)) return sendResult(res, jsonError("不允许此页面访问供应商认证。", 403));
      if (method === "POST" && req.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json") {
        return sendResult(res, jsonError("认证请求必须使用 JSON。", 415));
      }
      return sendResult(res, await providerRoute(method, route, method === "POST" ? await readJsonBody(req) : {}));
    }
    if (route.startsWith("/hardware/")) return sendResult(res, await station.route(req, route));
    if (route.startsWith("/runtime/")) return sendResult(res, await runtimeRequest(method, route, req.headers.origin, () => readJsonBody(req), service.signed));
    if (method === "GET" && route === "/health") return sendResult(res, json({ ok: true, service: "yunfeng-server", version: "0.1.0", runtimeGeneration: currentGeneration() }));

    // Agent RPC
    if (method === "POST" && route === "/agent/new") {
      return sendResult(res, await handleAgentNew(await readJsonBody(req)));
    }
    if (method === "GET" && route === "/agent/running") {
      return sendResult(res, json({ runningSessionIds: (await import("./rpc-manager.js")).getRunningRpcSessionIds() }));
    }
    if (method === "GET" && route === "/agent/running/events") {
      return sendResult(res, handleRunningEvents());
    }
    const agentCommandMatch = route.match(/^\/agent\/([^/]+)$/);
    if (agentCommandMatch && method === "POST") {
      return sendResult(res, await handleAgentCommand(decodeURIComponent(agentCommandMatch[1]), await readJsonBody(req)));
    }
    if (agentCommandMatch && method === "GET") {
      return sendResult(res, await handleAgentGet(decodeURIComponent(agentCommandMatch[1])));
    }
    const agentEventsMatch = route.match(/^\/agent\/([^/]+)\/events$/);
    if (agentEventsMatch && method === "GET") {
      return sendResult(res, await handleAgentEvents(decodeURIComponent(agentEventsMatch[1])));
    }

    // 任务领域 API（阶段 0+）: /api/tasks/...
    const result = await intake(req, pathname, route, query);
    if (result) return sendResult(res, result);
    if (method === "GET" && route === "/tasks/events") {
      return sendResult(res, handleTaskEventsGlobal());
    }
    const taskEventsMatch = route.match(/^\/tasks\/([^/]+)\/events$/);
    if (taskEventsMatch && method === "GET") {
      const lastEventIdHeader = req.headers["last-event-id"];
      const lastEventId = typeof lastEventIdHeader === "string" ? lastEventIdHeader : lastEventIdHeader?.[0];
      return sendResult(res, handleTaskEvents(decodeURIComponent(taskEventsMatch[1]), query, lastEventId));
    }
    const taskConversationMatch = route.match(/^\/tasks\/([^/]+)\/conversation$/);
    if (taskConversationMatch && method === "GET") {
      return sendResult(res, await handleTaskConversation(decodeURIComponent(taskConversationMatch[1]), query));
    }
    const taskCapabilitiesMatch = route.match(/^\/tasks\/([^/]+)\/capabilities$/);
    if (taskCapabilitiesMatch && method === "GET") {
      return sendResult(res, await handleTaskCapabilities(decodeURIComponent(taskCapabilitiesMatch[1])));
    }
    const bioMatch = route.match(/^\/tasks\/([^/]+)\/components\/bio$/);
    if (bioMatch && method === "POST") {
      if (req.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json") return sendResult(res, jsonError("工作台要求 JSON", 415));
      if (!acceptsLocalOrigin(req.headers.origin)) return sendResult(res, jsonError("禁止跨站操作", 403));
      return sendResult(res, await handleBio(decodeURIComponent(bioMatch[1]), await readJsonBody(req)));
    }
    const researchGraphMatch = route.match(/^\/tasks\/([^/]+)\/components\/research-graph$/);
    if (researchGraphMatch && method === "POST") return sendResult(res, await handleResearchGraph(decodeURIComponent(researchGraphMatch[1]), await readJsonBody(req)));
    const taskCommandsMatch = route.match(/^\/tasks\/([^/]+)\/commands$/);
    if (taskCommandsMatch && method === "POST") {
      return sendResult(res, await guardedWrite(handleTaskCommands, decodeURIComponent(taskCommandsMatch[1]), await readJsonBody(req), req.headers.origin));
    }
    const taskInterventionsMatch = route.match(/^\/tasks\/([^/]+)\/interventions$/);
    if (taskInterventionsMatch && method === "GET") {
      return sendResult(res, await handleTaskInterventions(decodeURIComponent(taskInterventionsMatch[1])));
    }
    const taskInterventionResolveMatch = route.match(/^\/tasks\/([^/]+)\/interventions\/([^/]+)$/);
    if (taskInterventionResolveMatch && method === "POST") {
      const requestId = decodeURIComponent(taskInterventionResolveMatch[2]);
      const resolve = (id: string, input: Record<string, unknown>) => handleTaskInterventionResolve(id, requestId, input);
      return sendResult(res, await guardedWrite(resolve,
        decodeURIComponent(taskInterventionResolveMatch[1]), await readJsonBody(req), req.headers.origin, "approval:" + requestId));
    }

    // 任务 Git 闭环
    const taskGitMatch = route.match(/^\/tasks\/([^/]+)\/git$/);
    if (taskGitMatch && method === "GET") {
      return sendResult(res, await handleTaskGit(decodeURIComponent(taskGitMatch[1])));
    }
    if (taskGitMatch && method === "POST") {
      return sendResult(res, await guardedWrite(handleTaskGitPush, decodeURIComponent(taskGitMatch[1]), {}, req.headers.origin, "git-push"));
    }
    const taskGitDiffMatch = route.match(/^\/tasks\/([^/]+)\/git\/diff$/);
    if (taskGitDiffMatch && method === "GET") {
      return sendResult(res, await handleTaskGitDiff(decodeURIComponent(taskGitDiffMatch[1]), query));
    }
    const taskGitCommitMatch = route.match(/^\/tasks\/([^/]+)\/git\/commit$/);
    if (taskGitCommitMatch && method === "POST") {
      return sendResult(res, await guardedWrite(handleTaskGitCommit, decodeURIComponent(taskGitCommitMatch[1]), await readJsonBody(req), req.headers.origin, "git-commit"));
    }
    const taskPatchMatch = route.match(/^\/tasks\/([^/]+)$/);
    if (taskPatchMatch && method === "PATCH") {
      return sendResult(res, await guardedWrite(handleTaskPatch, decodeURIComponent(taskPatchMatch[1]), await readJsonBody(req), req.headers.origin));
    }
    if (taskPatchMatch && method === "GET") {
      return sendResult(res, await handleTaskGet(decodeURIComponent(taskPatchMatch[1])));
    }

    // Sessions
    if (method === "GET" && route === "/sessions") {
      return sendResult(res, await handleSessionsList());
    }
    const sessionMatch = route.match(/^\/sessions\/([^/]+)$/);
    if (sessionMatch) {
      const id = decodeURIComponent(sessionMatch[1]);
      if (method === "GET") return sendResult(res, await handleSessionGet(id, query));
      if (method === "PATCH") return sendResult(res, await handleSessionPatch(id, await readJsonBody(req)));
      if (method === "DELETE") return sendResult(res, await handleSessionDelete(id));
    }
    const sessionCtxMatch = route.match(/^\/sessions\/([^/]+)\/context$/);
    if (sessionCtxMatch && method === "GET") {
      return sendResult(res, await handleSessionContext(decodeURIComponent(sessionCtxMatch[1]), query));
    }
    const sessionStateMatch = route.match(/^\/sessions\/([^/]+)\/state$/);
    if (sessionStateMatch && method === "GET") {
      return sendResult(res, await handleSessionState(decodeURIComponent(sessionStateMatch[1])));
    }
    const sessionThinkingMatch = route.match(/^\/sessions\/([^/]+)\/entries\/([^/]+)\/thinking$/);
    if (sessionThinkingMatch && method === "GET") {
      return sendResult(res, await handleSessionThinking(
        decodeURIComponent(sessionThinkingMatch[1]),
        decodeURIComponent(sessionThinkingMatch[2]),
        query,
      ));
    }

    // Models
    if (method === "GET" && route === "/models") {
      return sendResult(res, await handleModelsGet(query));
    }
    if (method === "GET" && route === "/models-config") {
      return sendResult(res, handleModelsConfigGet());
    }
    if (method === "PUT" && route === "/models-config") {
      return sendResult(res, handleModelsConfigPut(await readJsonBody(req)));
    }

    // Files: /files/[...path]
    if (route.startsWith("/files/") && method === "GET") {
      const segments = route.slice("/files/".length).split("/").filter(Boolean).map(decodeURIComponent);
      return sendResult(res, await handleFilesGet(segments, query));
    }

    // Git
    if (method === "GET" && route === "/git/status") {
      return sendResult(res, await handleGitStatus(query));
    }
    if (method === "GET" && route === "/git/diff") {
      return sendResult(res, await handleGitDiff(query));
    }

    // CWD / Home
    if (method === "GET" && route === "/cwd/browse") {
      return sendResult(res, await handleCwdBrowse(query));
    }
    if (method === "POST" && route === "/cwd/validate") {
      return sendResult(res, handleCwdValidate(await readJsonBody(req)));
    }
    if (method === "POST" && route === "/default-cwd") {
      return sendResult(res, handleDefaultCwd());
    }
    if (method === "GET" && route === "/home") {
      return sendResult(res, handleHome());
    }

    // Project trust
    if (method === "GET" && route === "/project-trust") {
      return sendResult(res, handleProjectTrustGet(query));
    }
    if (method === "POST" && route === "/project-trust") {
      return sendResult(res, handleProjectTrustPost(await readJsonBody(req)));
    }

    // Skills
    if (method === "GET" && route === "/skills") {
      return sendResult(res, await handleSkillsGet(query));
    }

    // 插件路由（插件贡献的 HTTP API）
    const pluginRoute = matchPluginRoute(pluginRoutes, method.toLowerCase(), route);
    if (pluginRoute) {
      const body = method === "GET" || method === "DELETE" ? {} : await readJsonBody(req);
      const context: RouteContext = { method, path: route, query, body };
      return sendResult(res, await pluginRoute.handler(context));
    }

    return sendResult(res, jsonError("Not found", 404));
  } catch (e) {
    return sendResult(res, jsonError(e instanceof Error ? e.message : String(e), 500));
  }
});

if (args.agentStation && !args.stationHome) configureHardwareAgent(args.agentStation);
const hardware = new HardwareHost(args.hardwareBin);
const station = new HardwareAdmin(hardware, args.stationHome, args.readStation);

// 初始化不能完成时不监听，单个插件的可恢复错误仍由注册表处理。
if (!args.stationHome) await getPluginRegistry().initAll().then(recoverWorkflows);
server.listen(args.port, "127.0.0.1", () => {
  if (!args.stationHome) {
    getResearchService().recover();
    recoverBranches();
  }
  const bound = server.address();
  if (!bound || typeof bound === "string") throw new Error("Server 未绑定本机 TCP 端口");
  service.publish(bound.port);
  console.log(`[server] listening on http://127.0.0.1:${bound.port}`);
  console.log(`PI_SERVER_READY ${bound.port}`);
});

let shuttingDown = false;
function shutdown(): void {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const cleanup of activeSse) {
    try { cleanup(); } catch { /* ignore */ }
  }
  server.close();
  hardware.close();
  if (args.stationHome) return;
  closeWorkflows();
  destroyAllSessions();
  void getResearchService().close().finally(() => getPluginRegistry().disposeAll()).then(
    () => process.exit(0),
    () => { console.error("[server] 清理失败，请核对未完成作业与内置终端"); process.exit(1); },
  );
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
