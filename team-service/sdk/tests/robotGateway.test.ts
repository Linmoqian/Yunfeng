/* 设备网关集成：以本机真实 HTTP 服务验证两类遥测和有线、无线配置。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import { test, type TestContext } from "node:test";
import { createArmTelemetryAdapter, createHttpRobotTelemetrySource, createVehicleTelemetryAdapter } from "../src/index.ts";

async function gateway(t: TestContext, route: RequestListener): Promise<string> {
  const server = createServer(route);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  }));
  const address = server.address();
  assert(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}

test("机械臂和车辆可经网线或 Wi-Fi 的网关配置读回各自属性", async (t) => {
  const requests: string[] = [];
  const address = await gateway(t, (request, response) => {
    requests.push(`${request.method} ${request.url}`);
    const arm = request.url === "/test/arm";
    const common = { sampledAt: new Date().toISOString(), emergencyStopped: false };
    const frame = arm
      ? { ...common, deviceId: "demo-arm", kind: "arm", joints: [
        { name: "base", kind: "revolute", positionRadians: 0.5 },
        { name: "lift", kind: "prismatic", positionMeters: 0.08 },
      ] }
      : { ...common, deviceId: "demo-car", kind: "vehicle", coordinates: { frameId: "test-map", xMeters: 0, yMeters: -2.5 } };
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.end(JSON.stringify({ payload: frame }));
  });
  const decode = (payload: unknown) => (payload as { payload: unknown }).payload;
  for (const medium of ["ethernet", "wifi"] as const) {
    const arm = createArmTelemetryAdapter({
      deviceId: "demo-arm", source: createHttpRobotTelemetrySource({ endpoint: address + "/test/arm", medium, decode }),
    });
    const car = createVehicleTelemetryAdapter({
      deviceId: "demo-car", source: createHttpRobotTelemetrySource({ endpoint: address + "/test/vehicle", medium, decode }),
    });
    await Promise.all([arm.connect(), car.connect()]);
    const [pose, localization] = await Promise.all([arm.telemetry(), car.telemetry()]);
    assert.equal(pose.medium, medium);
    assert.equal(localization.medium, medium);
    assert.deepEqual(pose.joints, [
      { name: "base", kind: "revolute", positionRadians: 0.5 },
      { name: "lift", kind: "prismatic", positionMeters: 0.08 },
    ]);
    assert.deepEqual(localization.coordinates, { frameId: "test-map", xMeters: 0, yMeters: -2.5 });
    await Promise.all([arm.disconnect(), car.disconnect()]);
  }
  assert.equal(requests.length, 8);
  assert(requests.every((request) => /^GET \/test\/(arm|vehicle)$/.test(request)));
});

test("拒绝重定向、越限流式响应、错误内容类型和设备网关权限错误", async (t) => {
  let unexpectedRequests = 0;
  const address = await gateway(t, (request, response) => {
    switch (request.url) {
      case "/redirect": response.writeHead(302, { Location: "/unexpected" }).end(); return;
      case "/oversized":
        response.setHeader("Content-Type", "application/json");
        response.write("[");
        response.end(" ".repeat(70_000) + "]");
        return;
      case "/invalid": response.writeHead(200, { "Content-Type": "text/plain" }).end("{}"); return;
      case "/denied": response.writeHead(403).end(); return;
      default: unexpectedRequests += 1; response.end();
    }
  });
  for (const [path, error] of [
    ["/redirect", "ROBOT_GATEWAY_REDIRECT"],
    ["/oversized", "ROBOT_GATEWAY_RESPONSE_TOO_LARGE"],
    ["/invalid", "ROBOT_GATEWAY_INVALID_RESPONSE"],
    ["/denied", "ROBOT_GATEWAY_ACCESS_DENIED"],
  ]) {
    const source = createHttpRobotTelemetrySource({ endpoint: address + path, medium: "ethernet" });
    await assert.rejects(source.read(new AbortController().signal), { message: error });
  }
  assert.equal(unexpectedRequests, 0);
});

test("读取网关响应体超时或主动取消时退出，凭据只接受 HTTPS", async (t) => {
  const address = await gateway(t, (_, response) => {
    response.writeHead(200, { "Content-Type": "application/json" });
    response.write("{");
  });
  const source = createHttpRobotTelemetrySource({ endpoint: address, medium: "wifi", timeoutMs: 150 });
  await assert.rejects(source.read(new AbortController().signal), { message: "ROBOT_GATEWAY_TIMEOUT" });
  const controller = new AbortController();
  const read = source.read(controller.signal);
  controller.abort();
  await assert.rejects(read, { message: "ROBOT_GATEWAY_CANCELLED" });
  assert.throws(() => createHttpRobotTelemetrySource({ endpoint: address, medium: "wifi", bearerToken: "fixture" }),
    { message: "ROBOT_GATEWAY_INVALID_ENDPOINT" });
  assert.throws(() => createHttpRobotTelemetrySource({ endpoint: "http://robot.example", medium: "wifi" }),
    { message: "ROBOT_GATEWAY_INVALID_ENDPOINT" });
});
