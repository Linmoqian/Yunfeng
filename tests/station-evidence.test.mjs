// 验证串口片段、录制与独立回放。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import { start, seedTasks } from "./hardware-server.mjs";
import { components, ext, launch, station } from "./station-fixture.mjs";

test("手动录制可停止和离线回放，容量不足明确停止，不代替取消采集", { skip: process.platform !== "win32", timeout: 100000 }, async t => {
  const { get, post, device, source } = await evidenceStation(t);
  const base = "/hardware/workspaces/dev/evidence";
  const startRecording = maxBytes => post(source + "/record", { label:"串口完整会话", maxBytes });
  assert.equal((await post(source + "-missing/record", { label:"无效来源", maxBytes:1024 })).status, 404);
  assert.deepEqual(await (await get({},base)).json(), {items:[]});
  const initial = await (await startRecording(1048576)).json();
  assert.equal(initial.state, "recording");
  assert.equal(initial.kind, "recording");
  assert.deepEqual(await (await get({},base+"/recordings")).json(), {items:[initial]});
  const consumers = await Promise.all(Array.from({ length: 16 }, () => get({},source+"/0")));
  assert.deepEqual(consumers.map(result => result.status), Array(16).fill(200));
  assert.equal((await startRecording(1048576)).status, 409);
  const stop = () => post(base + "/" + initial.id + "/stop", {});
  const completed = await (await stop()).json();
  assert.equal(completed.state, "stopped");
  assert.equal(completed.reason, "manual");
  assert.match(completed.digest, /^[a-f0-9]{64}$/);
  assert.deepEqual(await (await stop()).json(), completed);
  const full = await (await startRecording(1)).json();
  assert.equal(full.state, "stopped");
  assert.equal(full.reason, "capacity");
  assert.equal((await device.run("operation", "--id", "proof-run")).state, "running");
  await device.run("cancel", "--id", "proof-run");
  const replay = await (await get({}, base + "/" + initial.id)).json();
  assert.equal(replay.rows[0].text, "模拟启动\nFAULT 07\n");
  assert.equal(replay.digest, completed.digest);
  assert.equal((await get({}, "/hardware/workspaces/other/evidence/" + initial.id)).status, 404);
});

async function evidenceStation(t) {
  let live;
  t.after(async () => {
    if (live) { await device.run("stop"); await live.exit; }
  });
  const device = await station(t);
  await device.run("install", ...components.slice(0,-1), resolve("hardware-service/target/debug/examples/uart_fixture" + ext));
  live = await launch(device);
  const ids = await device.run("register", "--owner-name", "设备所有者", "--name", "测试站");
  await device.run("bind", "--kind", "uart", "--resource", "console", "--port", "COM9");
  const result = await device.run("capture", "--id", "proof-run", "--task", "dev", "--resource", "console",
    "--ttl-ms", "120000", "--baud", "115200");
  assert.equal(result.state, "running");
  const get = await start(t, undefined, false, seedTasks, device.home);
  const url = "/hardware/workspaces/dev/" + ids.nodeId + "/" + ids.memberId;
  const post = (path, data) => get({ method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data) },path);
  assert.equal((await post(url, {})).status, 200);
  return { ids, device, get, post, source: url + "/uart/proof-run" };
}

test("串口证据只保留选定区间和标记，跨任务不可见，采集结束后可独立回放", { skip: process.platform !== "win32", timeout: 100000 }, async t => {
  const { ids, device, get, post, source } = await evidenceStation(t);
  const list = "/hardware/workspaces/dev/evidence";
  const other = "/hardware/workspaces/other/evidence";
  const selection = { from: 1, to: 1, label: "首次启动故障" };
  assert.equal((await get({}, source + "/0")).status, 200);
  assert.deepEqual(await (await get({}, list)).json(), { items: [] });
  assert.equal((await post(source + "/clips", { ...selection, text:"注入记录" })).status, 400);
  assert.equal((await post(source + "/clips", { ...selection, to:2 })).status, 409);
  const created = await (await post(source + "/clips", selection)).json();
  assert.match(created.digest, /^[0-9a-f]{64}$/);
  assert.equal(created.nodeId, ids.nodeId);
  assert.equal(created.memberId, ids.memberId);
  assert.equal(created.operation, "proof-run");
  assert.equal(created.resource, "console");
  assert.equal(created.label, selection.label);
  await device.run("cancel", "--id", "proof-run");
  assert.deepEqual(await (await get({}, other)).json(), { items: [] });
  assert.equal((await get({}, other + "/" + created.id)).status, 404);
  assert.deepEqual(await (await get({}, list)).json(), { items: [created] });
  const replay = await (await get({}, list + "/" + created.id)).json();
  assert.equal(replay.rows[0].text, "模拟启动\nFAULT 07\n");
  assert.equal(replay.rows[0].seq, 1);
  assert.equal(replay.digest, created.digest);
  assert.equal((await device.run("operation", "--id", "proof-run")).state,"cancelled");
});
