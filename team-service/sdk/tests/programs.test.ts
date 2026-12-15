/* 经真实节点的成员凭据发布和发现程序能力，测试目录与当前团队隔离。
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { request } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { memberTransport, connectMember, ProgramMember, HumanMember } from "../src/index.ts";

async function station(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "yf-program-"));
  const binary = process.env.YUNFENG_TEST_TEAM_BIN ?? fileURLToPath(new URL("../../target/debug/yunfeng-team-node", import.meta.url));
  async function start() {
    const proc = spawn(binary, ["--data-dir", dir, "--name", "试验机"], { windowsHide: true });
    const lines = createInterface({ input: proc.stdout });
    const [ready] = await once(lines, "line", { signal: AbortSignal.timeout(15_000) });
    lines.close();
    const { address, id: nodeId } = JSON.parse(ready);
    return { proc, address, nodeId, exit: once(proc, "exit") };
  }
  let running = await start();
  t.after(async () => {
    if (running.proc.exitCode === null) running.proc.kill();
    await running.exit;
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const { address, nodeId } = running;
  const control = await readFile(join(dir, "control.token"), "utf8");
  async function admin(input: object) {
    const response = await fetch(running.address + "/v1/local", {
      method: "POST", body: JSON.stringify(input), signal: AbortSignal.timeout(5000),
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + control },
    });
    const data = await response.json();
    assert.equal(response.ok, true, data.error?.code);
    return data;
  }
  await admin({ action: "create", name: "设备组" });
  async function register(kind: "human" | "program", parentId?: string, id: string = crypto.randomUUID()) {
    const profile = { name: kind, kind, summary: "测试成员", access: "observer", enabled: true,
      robotControl: false, robot: null, assistant: null };
    await admin({ action: "member", member: { id, profile } });
    if (parentId) await admin({ action: "relation", relation: { memberId: id, parentId } });
    const { token } = await admin({ action: "grant", id });
    return { id, transport: memberTransport(address, token), service: connectMember(address, token) };
  }
  async function restart(id: string) {
    await admin({ action: "shutdown" });
    await running.exit;
    running = await start();
    const { token } = await admin({ action: "grant", id });
    return new ProgramMember(id, connectMember(running.address, token));
  }
  async function splitRequest() {
    const body = JSON.stringify({ action: "snapshot" });
    return new Promise<number | undefined>((resolve, reject) => {
      const req = request(address + "/v1/local", {
        method: "POST", signal: AbortSignal.timeout(4000),
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + control,
          "Content-Length": Buffer.byteLength(body) },
      }, response => {
        response.resume();
        response.once("end", () => resolve(response.statusCode));
      });
      req.on("error", reject);
      req.flushHeaders();
      setTimeout(() => req.end(body), 300);
    });
  }
  return { register, admin, nodeId, restart, splitRequest };
}

test("节点在请求头先到时等候合法请求体，保持管理请求完整", async t => {
  const { splitRequest } = await station(t);
  assert.equal(await splitRequest(), 200);
});

const catalog = {
  version: "1.0.0",
  capabilities: [{ id: "uart.observe", effect: "read" as const, cancellable: true }],
  resources: [{ id: "board-a", kind: "uart", capabilities: ["uart.observe"] }],
};

test("同名程序各自发布目录，直属成员可按宿主与成员编号识别资源", async t => {
  const { register, nodeId } = await station(t);
  const owner = await register("human");
  for (const version of ["1.0.0", "2.0.0"]) {
    const worker = await register("program", owner.id);
    await worker.transport.call({ action: "publishProgram", catalog: { ...catalog, version } });
  }
  const rows = await owner.transport.call<{ memberId: string; nodeId: string; catalog: typeof catalog }[]>({ action: "programs" });
  assert.equal(new Set(rows.map(r => r.memberId)).size, 2);
  assert.deepEqual(rows.map(r => r.catalog.version).sort(), ["1.0.0", "2.0.0"]);
  for (const row of rows) {
    assert.equal(row.nodeId, nodeId);
    assert.deepEqual(row.catalog.resources, catalog.resources);
    assert.deepEqual(row.catalog.capabilities, catalog.capabilities);
  }
});

test("不同宿主上的相同成员编号不会合并两个实例", async t => {
  const id = crypto.randomUUID();
  const machines = [await station(t), await station(t)];
  const programs = [];
  for (const [index, machine] of machines.entries()) {
    const member = await machine.register("program", undefined, id);
    const program = new ProgramMember(id, member.service);
    await program.publishProgram({ ...catalog, version: String(index) });
    programs.push(program);
  }
  assert.notEqual(machines[0].nodeId, machines[1].nodeId);
  for (const [index, program] of programs.entries()) {
    const [row] = await program.programs();
    assert.deepEqual([row.nodeId, row.memberId, row.catalog?.version], [machines[index].nodeId, id, String(index)]);
  }
});

test("目录由程序自行声明，其他成员不能冒名发布或读取无关设备", async t => {
  const { register } = await station(t);
  const worker = await register("program");
  const outsider = await register("human");
  const program = new ProgramMember(worker.id, worker.service);
  await program.publishProgram(catalog);
  assert.deepEqual((await program.programs())[0].catalog, catalog);
  assert.deepEqual(await new HumanMember(outsider.id, outsider.service).programs(), []);
  await assert.rejects(outsider.transport.call({ action: "publishProgram", catalog }), /NODE_FORBIDDEN/);
});

test("引用未声明能力或重复资源的目录不能覆盖有效版本", async t => {
  const { register } = await station(t);
  const worker = await register("program");
  const program = new ProgramMember(worker.id, worker.service);
  await program.publishProgram(catalog);
  for (const resources of [
    [{ ...catalog.resources[0], capabilities: ["uart.send"] }],
    [...catalog.resources, ...catalog.resources],
  ]) {
    await assert.rejects(program.publishProgram({ ...catalog, resources }), /COLLAB_INPUT/);
  }
  assert.deepEqual((await program.programs())[0].catalog, catalog);
});

test("普通在线心跳不代表程序可用，离线后必须重新发布目录", async t => {
  const { register } = await station(t);
  const worker = await register("program");
  const program = new ProgramMember(worker.id, worker.service);
  await program.reportStatus("online");
  const inspect = async () => (await program.programs())[0];
  assert.equal((await inspect()).catalog, null);
  await program.publishProgram(catalog);
  assert.equal((await inspect()).available, true);
  await program.reportStatus("offline");
  await program.reportStatus("online");
  assert.equal((await inspect()).available, false);
  assert.equal((await inspect()).catalog, null);
  await program.publishProgram({ ...catalog, version: "2.1.0" });
  assert.equal((await inspect()).catalog?.version, "2.1.0");
});

test("轮换凭据或停用再启用后旧目录不再可用", async t => {
  const { register, admin } = await station(t);
  const owner = await register("human");
  const worker = await register("program", owner.id);
  const program = new ProgramMember(worker.id, worker.service);
  const inspect = async () => (await new HumanMember(owner.id, owner.service).programs())[0];
  const { profile } = await program.identity();
  await program.publishProgram(catalog);
  for (const enabled of [false, true]) {
    await admin({ action: "member", member: { id: worker.id, profile: { ...profile, enabled } } });
  }
  assert.equal((await inspect()).available, false);
  await program.publishProgram(catalog);
  await admin({ action: "grant", id: worker.id, rotate: true });
  await assert.rejects(program.publishProgram(catalog), /NODE_FORBIDDEN/);
  assert.equal((await inspect()).catalog, null);
});

test("节点重启保留实例身份，目录只由新进程重新声明", async t => {
  const { register, restart, nodeId } = await station(t);
  const worker = await register("program");
  await new ProgramMember(worker.id, worker.service).publishProgram(catalog);
  const restored = await restart(worker.id);
  const [before] = await restored.programs();
  assert.deepEqual([before.memberId, before.nodeId, before.available, before.catalog],
    [worker.id, nodeId, false, null]);
  await restored.publishProgram({ ...catalog, version: "3.0.0" });
  assert.equal((await restored.programs())[0].catalog?.version, "3.0.0");
});

if (process.env.YUNFENG_TEST_PROGRAM_LEASE === "1") {
  test("真实租约超时后，旧程序离线且不返回过期资源", async t => {
    const { register } = await station(t);
    const worker = await register("program");
    const program = new ProgramMember(worker.id, worker.service);
    await program.publishProgram(catalog);
    assert.equal((await program.programs())[0].available, true);
    await new Promise(resolve => setTimeout(resolve, 91_000));
    const [result] = await program.programs();
    assert.equal(result.presence.status, "offline");
    assert.equal(result.available, false);
    assert.equal(result.catalog, null);
  });
}
