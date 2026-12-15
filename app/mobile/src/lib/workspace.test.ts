/* 移动任务分页和新建参数校验
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { it, vi, expect, afterEach } from "vitest";
import { GatewayClient } from "./gateway";

afterEach(() => { vi.unstubAllGlobals(); });

it("搜索与游标一起传递，新建提交首条消息、模型及项目", async () => {
  const request = vi.fn().mockImplementation(async () => Response.json({}));
  vi.stubGlobal("fetch", request);
  const client = new GatewayClient("https://example.test", "");
  await client.loadTasks({ q: "test", cursor: "page 2" });
  expect(request.mock.calls[0][0]).toContain("cursor=page+2");
  const options = { cwd: "/project", model: { provider: "sample", modelId: "a" } };
  await client.createTask("开始", options);
  expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({ message: "开始", ...options });
});
