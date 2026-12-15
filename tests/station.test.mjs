// 验证构建后的无窗口设备端 CLI，仅使用临时安装目录。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { mkdtemp, rm } from "node:fs/promises";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { start, seedTasks } from "./hardware-server.mjs";

const cli = resolve("app/cli/packages/cli/dist/index.js");
const ext = process.platform === "win32" ? ".exe" : "";
const components = [
  "--server", resolve("server/dist/index.js"),
  "--node-bin", process.env.YUNFENG_TEST_TEAM_BIN ?? resolve("team-service/target/debug/yunfeng-team-node" + ext),
  "--hardware-bin", resolve("hardware-service/target/debug/yunfeng-hardware" + ext),
];

async function station(t) {
  const home = await mkdtemp(join(tmpdir(), "station-"));
  t.after(() => rm(home, { recursive: true, force: true, maxRetries: 5 }));
  const args = action => [cli, "hardware", action, "--home", home];
  async function run(action, ...options) {
    const { stdout } = await promisify(execFile)(process.execPath, [...args(action), ...options],
      { windowsHide: true, timeout: 20000 });
    assert.ok(stdout.trim(), "设备管理命令应返回 JSON");
    return JSON.parse(stdout);
  }
  return { home, run, args };
}

test("无窗口安装记录组件，独立自检能识别可用组件和未配置工具", async t => {
  const { run } = await station(t);
  const installed = await run("install", ...components);
  assert.equal(installed.installed, true);
  const check = await run("doctor");
  assert.equal(check.installed, true);
  for (const component of ["server", "node", "hardware"]) {
    assert.equal(check.components[component].state, "verified");
  }
  assert.equal(check.components.hardware.protocol, 1);
  assert.equal(check.tools.openocd.state, "unconfigured");
  assert.equal(check.tools.esptool.state, "unconfigured");
  assert.equal(check.tools.pcan.state, "unconfigured");
});

async function launch(device) {
  const proc = spawn(process.execPath, device.args("start"), { windowsHide: true,
    env: { ...process.env, YUNFENG_TEAM_TLS_BIND: "127.0.0.1:0" } });
  const exited = once(proc, "close");
  const errors = [];
  proc.stderr.on("data", chunk => {
    const code = chunk.toString().match(/"error":"([A-Z_]+)"/);
    if (code) errors.push(code[1]);
  });
  const lines = createInterface({ input: proc.stdout });
  const ready = once(lines, "line", { signal: AbortSignal.timeout(45000) });
  const result = await Promise.race([ready, exited]);
  lines.close();
  assert.equal(typeof result[0], "string", "设备端应输出就绪状态并保持运行 " + errors.join(", "));
  assert.equal(JSON.parse(result[0]).running, true);
  return { exit: exited.then(([code]) => code) };
}

test("前台启动无窗口节点，另一个终端查询三个进程并停止", { timeout: 70000 }, async t => {
  const device = await station(t);
  await device.run("install", ...components);
  const { exit } = await launch(device);
  try {
    const status = await device.run("status");
    assert.equal(status.running, true);
    assert.equal(status.server.version, "0.1.0");
    assert.equal(status.hardware.protocol, 1);
    assert.match(status.node.id, /^[0-9a-f-]{36}$/);
    assert.doesNotMatch(JSON.stringify(status), /token|secret|credential/i);
  } finally {
    const stopping = await device.run("stop");
    assert.equal(stopping.stopping, true);
    assert.equal(await exit, 0);
  }
  assert.equal((await device.run("status")).running, false);
});

test("卸载只解除安装登记，保留设备端数据并允许重新安装", async t => {
  const { home, run } = await station(t);
  await run("install", ...components);
  const { readFile, writeFile } = await import("node:fs/promises");
  await writeFile(join(home, "audit.log"), "retained");
  assert.deepEqual(await run("uninstall"), { installed: false });
  assert.equal((await run("doctor")).installed, false);
  assert.equal(await readFile(join(home, "audit.log"), "utf8"), "retained");
  assert.equal((await run("install", ...components)).installed, true);
});

test("组件登记后被替换，自检指出受影响组件且启动被拒", async t => {
  const { home, run } = await station(t);
  const { copyFile, appendFile } = await import("node:fs/promises");
  const local = join(home, "probe" + ext);
  await copyFile(components.at(-1), local);
  await run("install", ...components.slice(0, -1), local);
  await appendFile(local, "changed");
  const check = await run("doctor");
  assert.equal(check.components.hardware.state, "changed");
  assert.equal(check.components.hardware.protocol, undefined);
  await assert.rejects(run("start"), /COMPONENT_CHANGED/);
  await assert.rejects(run("install", ...components), /ALREADY_INSTALLED/);
});

test("登记的程序在设备站重启后保持身份，并在停用时停止发布能力", { timeout: 100000 }, async t => {
  const device = await station(t);
  await device.run("install", ...components);
  let expected;
  for (let round = 0; round < 2; round++) {
    const { exit } = await launch(device);
    try {
      if (!round) {
        expected = await device.run("register", "--owner-name", "设备所有者", "--name", "嵌入式工作站");
        assert.match(expected.memberId, /^[a-f0-9-]{36}$/);
        assert.notEqual(expected.ownerId, expected.memberId);
      }
      const { program, node } = await device.run("status");
      assert.equal(program.nodeId, node.id);
      assert.equal(program.memberId, expected.memberId);
      assert.equal(program.ownerId, expected.ownerId);
      assert.equal(program.available, true);
      assert.ok(program.capabilities.includes("resource.reserve"));
      if (round) {
        await device.run("disable");
        assert.equal((await device.run("status")).program.available, false);
      }
    } finally {
      await device.run("stop");
      await exit;
    }
  }
});

function confirm(device, id, code) {
  return new Promise((done, fail) => {
    const proc = execFile(process.execPath, [...device.args("confirm"), "--session", id],
      { windowsHide: true, timeout: 15000 }, err => err ? fail(err) : done());
    proc.stdin.end(code + "\n");
  });
}

if (process.env.YUNFENG_TEST_STATION_TLS === "1") {
  test("两台本机测试站须双端确认配对码，任一端可撤销信任", { timeout: 110000 }, async t => {
    const a = await station(t), b = await station(t);
    const live = [];
    try {
      for (const device of [a, b]) {
        await device.run("install", ...components);
        live.push([device, await launch(device)]);
      }
      const { address } = await b.run("network");
      assert.match(address, /^https:\/\/127\.0\.0\.1:\d+$/);
      const { pairings: [pair] } = await a.run("pair", "--address", address);
      const { pairings: [pending] } = await b.run("pairings");
      assert.ok(pair.code && pair.code === pending.code && pair.id === pending.id);
      await assert.rejects(confirm(b, pair.id, pair.code === "000-000" ? "001-000" : "000-000"));
      await confirm(a, pair.id, pair.code);
      assert.equal((await b.run("network")).trusted.length, 0);
      await confirm(b, pair.id, pair.code);
      let peers = [];
      for (let i = 0; i < 20 && !peers.length; i++) {
        peers = (await a.run("network")).trusted;
      }
      assert.equal(peers.length, 1);
      assert.equal((await b.run("network")).trusted.length, 1);
      assert.equal(peers[0].id, pair.peerId);
      await a.run("unpair", "--peer", pair.peerId);
      assert.equal((await a.run("network")).trusted.length, 0);
    } finally {
      for (const [device, task] of live) {
        await device.run("stop");
        await task.exit;
      }
    }
  });
}

function bind(device, name, kind, descriptor) {
  return new Promise((done, fail) => {
    const proc = execFile(process.execPath, [...device.args("bind"), "--resource", name, "--kind", kind],
      { windowsHide: true, timeout: 15000 }, (err, output) => err ? fail(err) : done(JSON.parse(output)));
    proc.stdin.on("error", fail);
    proc.stdin.end(JSON.stringify(descriptor) + "\n");
  });
}

test("绑定需稳定硬件标识和位置，状态只展示别名且不冒充已检测", { timeout: 65000 }, async t => {
  const device = await station(t);
  await device.run("install", ...components);
  const { exit } = await launch(device);
  try {
    await device.run("register", "--owner-name", "设备所有者", "--name", "工作站");
    await assert.rejects(bind(device, "console", "uart", { identity: "COM7", location: "slot-1" }), /INVALID_BINDING/);
    await assert.rejects(bind(device, "console", "uart", { identity: "usb-fixture-1" }), /INVALID_BINDING/);
    for (const kind of ["board", "uart", "probe", "pcan"]) {
      const descriptor = { identity: "usb-fixture-" + kind, location: "slot-" + kind };
      const saved = await bind(device, "test-" + kind, kind, descriptor);
      assert.equal(saved.verified, false);
      assert.doesNotMatch(JSON.stringify(saved), /usb-fixture|slot-/);
    }
    const status = await device.run("status");
    assert.equal(status.program.resources.length, 4);
    assert.ok(status.program.resources.every(row => row.verified === false));
    assert.doesNotMatch(JSON.stringify(status), /usb-fixture|slot-/);
  } finally {
    await device.run("stop");
    await exit;
  }
});

test("串口工作台只读关联任务获准的采集，解除关联立即失效", { skip: process.platform !== "win32", timeout: 100000 }, async t => {
  const device = await station(t);
  await device.run("install", ...components.slice(0,-1), resolve("hardware-service/target/debug/examples/uart_fixture" + ext));
  const { exit } = await launch(device);
  try {
    const ids = await device.run("register", "--owner-name", "设备所有者", "--name", "测试站");
    await device.run("bind", "--kind", "uart", "--resource", "console", "--port", "COM9");
    const result = await device.run("capture", "--id", "trace-1", "--task", "dev", "--resource", "console",
      "--ttl-ms", "60000", "--baud", "115200");
    assert.equal(result.state, "running");
    const get = await start(t, undefined, false, seedTasks, device.home);
    const url = task => "/hardware/workspaces/" + task + "/" + ids.nodeId + "/" + ids.memberId;
    const change = (task, method) => get({ method, headers: { "Content-Type": "application/json" } }, url(task));
    const read = task => get({}, url(task) + "/uart/trace-1/0");
    assert.equal((await read("dev")).status, 404);
    for (const task of ["dev", "other"]) assert.equal((await change(task,"POST")).status, 200);
    const list = await (await get({},url("dev") + "/uart")).json();
    assert.deepEqual(list.channels, [{ id: "trace-1", resource: "console", baud: 115200 }]);
    const batch = await (await read("dev")).json();
    assert.equal(batch.taskId, "dev");
    assert.equal(batch.rows[0].text, "模拟启动\nFAULT 07\n");
    assert.equal((await read("other")).status, 404);
    assert.equal((await get({headers:{Origin:"https://example.org"}},url("dev") + "/uart")).status,403);
    await change("dev","DELETE");
    assert.equal((await read("dev")).status, 404);
  } finally {
    await device.run("stop");
    await exit;
  }
});

test("串口任务通过原操作号读取字节，错任务、改参和取消后均不得读取", {skip: process.platform !== "win32", timeout: 100000}, async t => {
  const device = await station(t);
  const fixture = resolve("hardware-service/target/debug/examples/uart_fixture" + ext);
  await device.run("install", ...components.slice(0,-1), fixture);
  const { exit } = await launch(device);
  try {
    await device.run("register", "--owner-name", "设备所有者", "--name", "测试站");
    await device.run("bind", "--kind", "uart", "--resource", "console", "--port", "COM9");
    const capture = baud => device.run("capture", "--id", "read-1", "--task", "task-a",
      "--resource", "console", "--ttl-ms", "60000", "--baud", baud);
    const read = task => device.run("read", "--id", "read-1", "--task", task, "--after", "0");
    const receipt = await capture("115200");
    assert.equal(receipt.state, "running");
    assert.equal(receipt.action, "uart.capture");
    await assert.rejects(read("task-b"), /STATION_UNAVAILABLE/);
    const first = await read("task-a");
    assert.equal(first.rows[0].text, "模拟启动\nFAULT 07\n");
    assert.equal(first.cursor, 1);
    assert.equal(first.gap, 0);
    assert.equal(first.resource, "console");
    assert.equal((await capture("115200")).createdAt, receipt.createdAt);
    await assert.rejects(capture("9600"), /OPERATION_CONFLICT/);
    assert.deepEqual(await read("task-a"), first);
    await device.run("cancel", "--id", "read-1");
    await assert.rejects(read("task-a"), /STATION_UNAVAILABLE/);
  } finally {
    await device.run("stop");
    await exit;
  }
});

test("本机串口枚举只返回端口名与可绑定状态，无稳定标识不能登记", {skip: process.platform !== "win32", timeout: 90000}, async t => {
  const device = await station(t);
  await device.run("install", ...components);
  const { exit } = await launch(device);
  try {
    await device.run("register", "--owner-name", "设备所有者", "--name", "嵌入式工作站");
    const scan = await device.run("ports");
    assert.ok(Array.isArray(scan.ports));
    for (const port of scan.ports) {
      assert.deepEqual(Object.keys(port).sort(), ["bindable", "port"]);
      assert.match(port.port, /^COM[0-9]+$/);
      assert.equal(typeof port.bindable, "boolean");
    }
    await assert.rejects(device.run("bind", "--kind", "uart", "--resource", "console", "--port", "COM999999999"),
      /PORT_UNVERIFIED/);
  } finally {
    await device.run("stop");
    await exit;
  }
});

test("原生预留到期后查询得到终态，取消不会伪造释放结果", { timeout: 60000 }, async t => {
  const device = await station(t);
  await device.run("install", ...components);
  const { exit } = await launch(device);
  try {
    await device.run("register", "--owner-name", "所有者", "--name", "工作站");
    await bind(device, "channel", "uart", { identity: "fixture", location: "slot" });
    const submit = () => device.run("submit", "--id", "one", "--task", "t", "--resource", "channel", "--ttl-ms", "20");
    await submit();
    await new Promise(done => setTimeout(done, 100));
    const receipt = await device.run("operation", "--id", "one");
    assert.equal(receipt.state, "succeeded");
    assert.equal((await device.run("cancel", "--id", "one")).cancel, "finished");
    assert.deepEqual(await submit(), receipt);
  } finally {
    await device.run("stop");
    await exit;
  }
});

test("取消回执独立于原操作，重复取消不会释放后来者", { timeout: 65000 }, async t => {
  const device = await station(t);
  await device.run("install", ...components);
  const { exit } = await launch(device);
  const submit = (id, ttl = "30000") => device.run("submit", "--id", id, "--task", "task-a", "--resource", "serial", "--ttl-ms", ttl);
  try {
    await device.run("register", "--owner-name", "所有者", "--name", "工作站");
    await bind(device, "serial", "uart", { identity: "fixture", location: "slot" });
    assert.equal((await submit("first")).state, "running");
    assert.equal((await submit("second")).reason, "RESOURCE_BUSY");
    await bind(device, "loader", "uart", { identity: "fixture", location: "slot" });
    const alias = await device.run("submit", "--id", "alias", "--task", "task-a", "--resource", "loader", "--ttl-ms", "5000");
    assert.equal(alias.reason, "RESOURCE_BUSY");
    const receipt = await device.run("cancel", "--id", "first");
    assert.equal(receipt.cancel, "released");
    assert.equal((await device.run("operation", "--id", "first")).state, "cancelled");
    assert.equal((await submit("third")).state, "running");
    assert.deepEqual(await device.run("cancel", "--id", "first"), receipt);
    assert.equal((await submit("fourth")).reason, "RESOURCE_BUSY");
    await assert.rejects(submit("first", "10"), /OPERATION_CONFLICT/);
  } finally {
    await device.run("stop");
    await exit;
  }
});

test("设备站按原号查询通道预留，重启保留回执且不重放", { timeout: 95000 }, async t => {
  const device = await station(t);
  await device.run("install", ...components);
  const id = "run-001";
  const submit = () => device.run("submit", "--id", id, "--task", "task-a", "--resource", "console", "--ttl-ms", "30000");
  const inspect = () => device.run("operation", "--id", id);
  const first = await launch(device);
  try {
    await device.run("register", "--owner-name", "所有者", "--name", "工作站");
    await bind(device, "console", "uart", { identity: "fixture", location: "slot" });
    const receipt = await submit();
    assert.equal(receipt.id, id);
    assert.equal(receipt.state, "running");
    assert.equal(receipt.taskId, "task-a");
    assert.equal(receipt.action, "resource.reserve");
    assert.deepEqual(await inspect(), receipt);
  } finally {
    await device.run("stop");
    await first.exit;
  }
  const second = await launch(device);
  try {
    const recovered = await inspect();
    assert.equal(recovered.state, "interrupted");
    assert.deepEqual(await submit(), recovered);
  } finally {
    await device.run("stop");
    await second.exit;
  }
});

test("本机管理者可查询当前程序的委托，默认没有执行授权", { timeout: 60000 }, async t => {
  const device = await station(t);
  await device.run("install", ...components);
  const { exit } = await launch(device);
  try {
    const instance = await device.run("register", "--owner-name", "所有者", "--name", "工作站");
    const grants = await device.run("delegations");
    assert.equal(grants.memberId, instance.memberId);
    assert.equal(grants.nodeId, instance.nodeId);
    assert.deepEqual(grants.delegations, []);
  } finally {
    await device.run("stop");
    await exit;
  }
});
