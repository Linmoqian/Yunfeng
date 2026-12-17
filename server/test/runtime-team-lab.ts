// 独立进程的 Server 与团队节点，固定到本次测试创建的回环宿主。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { taskNode } from "../../team-service/sdk/tests/task-node.ts";
import { start } from "../scripts/personal-server.mjs";

export async function teamLab(t: TestContext) {
  const node = await taskNode(t);
  const root = mkdtempSync(join(tmpdir(), "yf-team-runtime-"));
  const opened: Array<Awaited<ReturnType<typeof start>>> = [];
  t.after(async () => {
    for (const server of opened) await server.stop();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const open = async (dataRoot = root) => {
    const previous = process.env.YUNFENG_TEAM_NODE_URL;
    try {
      process.env.YUNFENG_TEAM_NODE_URL = node.address;
      const server = await start(dataRoot, undefined, undefined, root);
      opened.push(server);
      return server;
    } finally {
      if (previous === undefined) delete process.env.YUNFENG_TEAM_NODE_URL;
      else process.env.YUNFENG_TEAM_NODE_URL = previous;
    }
  };
  let server = await open();
  const owner = await node.register("主管", "editor");
  const worker = await node.register("负责人", "contributor", owner.id);
  const reviewer = await node.register("复核员", "contributor", owner.id);
  const create = async (assignmentId: string, memberId = worker.id) => {
    const assignment = { assignmentId, memberId, nodeId: node.nodeId };
    const { task } = await server.api("tasks", { cwd: server.cwd, assignment, message: "复核基线" });
    return task;
  };
  return {
    node, owner, worker, reviewer, create, url: () => server.url, cwd: server.cwd, home: root,
    peer: () => open(join(root, "peer")),
    api: (path: string, body?: unknown, method?: string) => server.api(path, body, method),
    restart: async () => { await server.crash(); server = await open(); },
  };
}
