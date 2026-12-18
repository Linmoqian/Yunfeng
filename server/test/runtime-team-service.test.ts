// 用真实成员节点和独立用户服务验证两个身份边界，所有凭据限当前夹具。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { userServiceProof } from "../../team-service/sdk/user-service.mjs";
import { connectMember, HumanMember, type TeamServiceProof } from "../../team-service/sdk/src/index.ts";
import { taskNode } from "../../team-service/sdk/tests/task-node.ts";
import { serviceLab } from "./runtime-service-lab.js";

async function localTeam(t: TestContext) {
  const node = await taskNode(t);
  const owner = await node.register("发起人", "editor");
  const { token } = await node.admin({ action: "grant", id: owner.id });
  const create = (proof?: TeamServiceProof) => new HumanMember(owner.id, connectMember(node.address, token, proof));
  const before = process.env.YUNFENG_TEAM_NODE_URL;
  process.env.YUNFENG_TEAM_NODE_URL = node.address;
  const lab = serviceLab(t);
  if (before === undefined) delete process.env.YUNFENG_TEAM_NODE_URL;
  else process.env.YUNFENG_TEAM_NODE_URL = before;
  return { lab, owner, create };
}

test("双重认证只对已核实的独立服务生效，缺任一凭据均不能读取成员目录", async t => {
  const { lab, owner, create } = await localTeam(t);
  const { url } = await lab.start();
  const directory = { action: "directory" as const };
  await assert.rejects(create().teamTask(url, directory), /service_auth_required/);
  const proof = userServiceProof(lab.data);
  const { members } = await create(proof).teamTask(url, directory);
  assert.equal(members[0]?.memberId, owner.id);
  await assert.rejects(create(async () => null).teamTask(url, directory), /TEAM_SERVICE_UNVERIFIED/);
  await assert.rejects(create(proof).teamTask("http://127.0.0.1:1", directory), /TEAM_SERVICE_UNVERIFIED/);
  await assert.rejects(create(proof).teamTask("https://example.invalid", directory), /MEMBER_INVALID_ADDRESS/);
});

test("端口被占且响应不含本次挑战的证明时，拒绝提供团队签名", async t => {
  const fixture = serviceLab(t);
  const received: string[] = [];
  const imposter = createServer((req, res) => {
    received.push(req.method + " " + req.url);
    res.setHeader("X-Yunfeng-Identity", "0".repeat(64));
    res.end("{}");
  });
  imposter.listen(0, "127.0.0.1");
  await once(imposter, "listening");
  t.after(() => { imposter.close(); });
  const endpoint = imposter.address();
  assert.ok(endpoint && typeof endpoint !== "string");
  await writeFile(join(fixture.root, "user-service.json"), JSON.stringify({
    version: 1, port: endpoint.port, pid: process.pid, clientKey: randomBytes(32).toString("hex"),
  }), { mode: 0o600 });
  const proof = userServiceProof(fixture.root);
  await assert.rejects(proof({ method: "POST", path: "/api/runtime/team", body: "{}" }), /TEAM_SERVICE_UNVERIFIED/);
  assert.deepEqual(received, ["GET /api/health"]);
});
