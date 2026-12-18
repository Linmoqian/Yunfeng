/* 验证两类设备遥测、团队授权、采样校验与连接取消。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { RoboticArm, VehicleRobot } from "../src/robots.ts";
import { createArmTelemetryAdapter, createVehicleTelemetryAdapter } from "../src/robotTelemetry.ts";
import type { MemberObservation, MemberService, RobotKind, RobotTelemetrySource } from "../src/types.ts";

const at = "2026-11-30T03:00:00.200Z";
const id = "test-robot";
const receivedAt = "2026-11-30T03:00:00.500Z";
const arm = {
  deviceId: id,
  kind: "arm",
  mode: "hardware",
  valid: true,
  sampledAt: at,
  emergencyStopped: false,
  joints: [
    { name: "base", kind: "revolute", positionRadians: -0.25 },
    { name: "slide", kind: "prismatic", positionMeters: 0.3 },
  ],
};
const car = {
  deviceId: id,
  kind: "vehicle",
  sampledAt: at,
  emergencyStopped: true,
  batteryPercent: 80,
  coordinates: { frameId: "project/map", xMeters: -7.1, yMeters: 0.25 },
};

function source(read: RobotTelemetrySource["read"], medium: RobotTelemetrySource["medium"] = "wifi"): RobotTelemetrySource {
  return { medium, read };
}

function team(kind: RobotKind, authorizeRobot: MemberService["authorizeRobot"]): MemberService {
  const identity: MemberObservation["identity"] = { id: "member", profile: {
    name: "机器人示例", kind: "robot", access: "observer", summary: "", enabled: true, robotControl: false,
    assistant: null, robot: { kind, model: "", capabilities: [] },
  } };
  const observation: MemberObservation = { identity, children: [], presence: [], messages: [], files: [], boards: [] };
  return {
    authorizeRobot,
    async identity() { return identity; },
    async observe<T>() { return observation as T; },
    async reportStatus() { return observation; },
    async children() { return []; },
    async sendMessage() {},
    async publishAnnouncement() {},
    async shareFile() {},
    async readFile() {},
  };
}

function defer<T>() {
  let finish = (_value: T) => {};
  const promise = new Promise<T>((resolve) => { finish = resolve; });
  return { promise, finish: (value: T) => finish(value) };
}

test("机械臂使用遥测许可连接，保留各关节的真实单位和时间", async (ctx) => {
  ctx.mock.method(Date, "now", () => Date.parse(receivedAt));
  const operations: string[] = [];
  let reads = 0;
  const adapter = createArmTelemetryAdapter({
    deviceId: id,
    source: source(async () => { ++reads; return arm; }, "ethernet"),
  });
  const robot = new RoboticArm("member", team("arm", async (operation) => { operations.push(operation); }), adapter);
  await assert.rejects(robot.readTelemetry(), { message: "ROBOT_DISCONNECTED" });
  await Promise.all([robot.connect(), robot.connect()]);
  const result = await robot.readTelemetry();
  assert.equal(reads, 2);
  assert.deepEqual(result, {
    connected: true, deviceId: id, kind: "arm", medium: "ethernet", mode: "hardware", timestamp: at, receivedAt,
    emergencyStopped: false, joints: arm.joints,
  });
  await assert.rejects(robot.execute({ action: "joints", positionsRadians: [0], maxRadiansPerSecond: 1 }), { message: "ROBOT_READ_ONLY" });
  await assert.rejects(robot.emergencyStop(), { message: "ROBOT_READ_ONLY" });
  await robot.disconnect();
  assert.deepEqual(operations, ["telemetry", "telemetry", "telemetry", "telemetry"]);
  await assert.rejects(robot.readTelemetry(), { message: "ROBOT_DISCONNECTED" });
});

test("车辆共享在途读取并保留网关实际坐标和急停读数", async (ctx) => {
  ctx.mock.method(Date, "now", () => Date.parse(receivedAt));
  let reads = 0;
  const robot = new VehicleRobot("member", team("vehicle", async () => {}), createVehicleTelemetryAdapter({
    deviceId: id, source: source(async () => { ++reads; return car; }),
  }));
  await robot.connect();
  const [first, second] = await Promise.all([robot.readTelemetry(), robot.readTelemetry()]);
  assert.equal(reads, 2);
  assert.deepEqual(first.coordinates, { frameId: "project/map", xMeters: -7.1, yMeters: 0.25 });
  assert.equal(first.medium, "wifi");
  assert.equal(first.mode, "unknown");
  assert.equal(first.batteryPercent, 80);
  assert.equal(first.emergencyStopped, true);
  assert.equal(first.timestamp, at);
  assert.deepEqual(first, second);
});

test("拒绝串错设备、错误单位、不可用时间和缺少参考坐标系", async (ctx) => {
  ctx.mock.method(Date, "now", () => Date.parse(receivedAt));
  const make = (frame: unknown) => createArmTelemetryAdapter({ deviceId: id, source: source(async () => frame) });
  const invalidArmFrames = [
    [undefined, "ROBOT_INVALID_TELEMETRY"],
    [{ ...arm, deviceId: "other" }, "ROBOT_DEVICE_MISMATCH"],
    [{ ...arm, kind: "vehicle" }, "ROBOT_KIND_MISMATCH"],
    [{ ...arm, emergencyStopped: null }, "ROBOT_INVALID_TELEMETRY"],
    [{ ...arm, valid: false }, "ROBOT_INVALID_TELEMETRY"],
    [{ ...arm, valid: "true" }, "ROBOT_INVALID_TELEMETRY"],
    [{ ...arm, mode: "real" }, "ROBOT_INVALID_TELEMETRY"],
    [{ ...arm, batteryPercent: 101 }, "ROBOT_INVALID_TELEMETRY"],
    [{ ...arm, sampledAt: "2026-02-31T03:00:00Z" }, "ROBOT_INVALID_TELEMETRY"],
    [{ ...arm, sampledAt: "2026-11-30T03:00:00.200+00:00" }, "ROBOT_INVALID_TELEMETRY"],
    [{ ...arm, sampledAt: "2026-11-30T02:59:58.000Z" }, "ROBOT_STALE_TELEMETRY"],
    [{ ...arm, sampledAt: "2026-11-30T03:00:01.700Z" }, "ROBOT_STALE_TELEMETRY"],
    [{ ...arm, joints: [arm.joints[0], arm.joints[0]] }, "ROBOT_INVALID_TELEMETRY"],
    [{ ...arm, joints: [{ name: "base", kind: "revolute", positionRadians: 1, positionMeters: 2 }] }, "ROBOT_INVALID_TELEMETRY"],
  ] as const;
  for (const [frame, message] of invalidArmFrames) await assert.rejects(make(frame).connect(), { message });
  for (const position of [{ xMeters: 0, yMeters: 0 }, { frameId: "map", xMeters: Infinity, yMeters: 0 }]) {
    const invalidVehicle = createVehicleTelemetryAdapter({ deviceId: id, source: source(async () => ({ ...car, coordinates: position })) });
    await assert.rejects(invalidVehicle.connect(), { message: "ROBOT_INVALID_TELEMETRY" });
  }
});

test("保留重复样本的采样时间并拒绝回退的样本", async (ctx) => {
  ctx.mock.method(Date, "now", () => Date.parse(receivedAt));
  const newest = "2026-11-30T03:00:00.200123456Z";
  let time = newest;
  const adapter = createVehicleTelemetryAdapter({ deviceId: id, source: source(async () => ({ ...car, sampledAt: time, mode: "simulation" })) });
  await adapter.connect();
  const first = await adapter.telemetry();
  assert.equal(first.timestamp, newest);
  assert.equal(first.mode, "simulation");
  time = "2026-11-30T03:00:00.200123455Z";
  await assert.rejects(adapter.telemetry(), { message: "ROBOT_OUT_OF_ORDER_TELEMETRY" });
  time = "2026-11-30T03:00:00.300Z";
  assert.equal((await adapter.telemetry()).timestamp, time);
});

test("断开能取消在途请求，旧连接迟到的结果不会污染重连", async (ctx) => {
  ctx.mock.method(Date, "now", () => Date.parse(receivedAt));
  const begun = defer<AbortSignal>();
  const late = defer<unknown>();
  let reads = 0;
  const adapter = createArmTelemetryAdapter({ deviceId: id, source: source(async (signal) => {
    if (++reads === 1) {
      begun.finish(signal);
      return late.promise;
    }
    return arm;
  }) });
  const disconnectedRead = assert.rejects(adapter.connect(), { message: "ROBOT_DISCONNECTED" });
  const signal = await begun.promise;
  await adapter.disconnect();
  assert.equal(signal.aborted, true);
  await disconnectedRead;
  await adapter.connect();
  late.finish({ ...arm, deviceId: "old-result" });
  assert.equal((await adapter.telemetry()).deviceId, id);
});

test("等待遥测授权时断开也能取消连接，网关不会被调用", async () => {
  const begun = defer<void>();
  const permission = defer<void>();
  let reads = 0;
  const robot = new RoboticArm("member", team("arm", async () => { begun.finish(); await permission.promise; }),
    createArmTelemetryAdapter({ deviceId: id, source: source(async () => { ++reads; return arm; }) }));
  const connection = assert.rejects(robot.connect(), { message: "ROBOT_DISCONNECTED" });
  await begun.promise;
  await robot.disconnect();
  permission.finish();
  await connection;
  assert.equal(reads, 0);
});
