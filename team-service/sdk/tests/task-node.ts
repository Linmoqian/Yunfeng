// 在临时目录启动本机团队节点，成员接口和 Server 验收共用真实凭据。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { memberTransport, connectMember, HumanMember } from "../src/index.ts";
import type { MemberAccess } from "../src/types.ts";

export async function taskNode(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "yf-team-job-"));
  const binary = process.env.YUNFENG_TEST_TEAM_BIN ?? fileURLToPath(new URL("../../target/debug/yunfeng-team-node", import.meta.url));
  const proc = spawn(binary, ["--data-dir", dir, "--name", "协作验收节点"], { windowsHide: true });
  const exit = once(proc, "exit");
  const lines = createInterface({ input: proc.stdout });
  t.after(async () => {
    lines.close();
    if (proc.exitCode === null) proc.kill();
    await exit;
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const [ready] = await once(lines, "line", { signal: AbortSignal.timeout(15_000) });
  const { address, id: nodeId } = JSON.parse(ready);
  const control = await readFile(join(dir, "control.token"), "utf8");
  async function admin(input: object) {
    const res = await fetch(address + "/v1/local", {
      method: "POST", body: JSON.stringify(input), signal: AbortSignal.timeout(5000),
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + control },
    });
    const data = await res.json();
    assert.equal(res.ok, true, data.error?.code);
    return data;
  }
  await admin({ action: "create", name: "临时协作组" });
  async function register(name: string, access: MemberAccess, parentId?: string) {
    const id = crypto.randomUUID();
    const profile = { name, kind: "human", access, summary: "验收成员", enabled: true,
      robotControl: false, robot: null, assistant: null };
    await admin({ action: "member", member: { id, profile } });
    if (parentId) await admin({ action: "relation", relation: { memberId: id, parentId } });
    const { token } = await admin({ action: "grant", id });
    const member = new HumanMember(id, connectMember(address, token));
    return { id, member, profile, transport: memberTransport(address, token) };
  }
  return { register, admin, address, nodeId };
}
