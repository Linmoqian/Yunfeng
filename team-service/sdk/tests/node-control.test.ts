/* 电脑控制 SDK 的回环权限边界；不启动节点、不接触真实控制凭据。
 * Created on 2026-10-28
 * @author: https://github.com/Linmoqian
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { TeamNodeControl } from "../src/TeamNodeControl.ts";

test("电脑控制仅在回环入口使用明确注入的控制凭据", async () => {
  assert.throws(() => new TeamNodeControl("http://192.0.2.1:1234", "fixture"));
  assert.throws(() => new TeamNodeControl("http://user@127.0.0.1:1234", "fixture"));
  const saved = globalThis.fetch;
  const calls: Record<string, unknown>[] = [];
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), "http://127.0.0.1:1234/v1/local");
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer fixture");
    assert.equal(init?.redirect, "error");
    calls.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ network: { trusted: [] } }), { status: 200 });
  };
  try {
    const client = new TeamNodeControl("http://127.0.0.1:1234", "fixture");
    await client.authorize("owner", true);
    await client.pair("https://192.0.2.1:4567");
    await client.confirm("session", "123-456");
    await client.relation("agent", "human");
    await client.revoke("computer");
    assert.deepEqual(calls.map((call) => call.action), ["ownership", "network", "network", "relation", "network"]);
    assert.equal(calls[1].operation, "pair");
  } finally { globalThis.fetch = saved; }
});
