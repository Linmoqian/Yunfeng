/* Pi 认证桥接回归：SDK 持久化、隔离、取消与错误脱敏。
 * Created on 2026-10-28
 * @author: https://github.com/Linmoqian
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { ProviderAuthSessions } from "../src/agent/provider-auth.js";
import { PiProviderSettings } from "../src/agent/provider-settings.js";
import { isLocalProviderOrigin } from "../src/agent/provider-routes.js";

async function until(check: () => boolean) {
  for (let i = 0; i < 100; i++) { if (check()) return; await delay(20); }
  assert.fail("认证状态未在预期时间内更新");
}

test("实际 Pi SDK 目录、API Key 交互及重建后的凭据状态，不调用供应商网络", async () => {
  const dir = mkdtempSync(join(tmpdir(), "yf-provider-sdk-"));
  const settings = new PiProviderSettings(dir);
  let id: string | undefined;
  try {
    const entries = await settings.list();
    const openai = entries.find((item) => item.id === "openai");
    assert.ok(openai?.methods.some((method) => method.type === "api_key"));
    assert.ok(entries.some((item) => item.methods.some((method) => method.type === "oauth")));
    id = settings.auth.start("openai", "api_key").id;
    await until(() => Boolean(settings.auth.get(id!).prompt));
    const prompt = settings.auth.get(id).prompt!;
    assert.equal(prompt.type, "secret");
    assert.throws(() => settings.auth.answer(id!, prompt.id, "!do-not-execute"), /命令/);
    settings.auth.answer(id, prompt.id, "test-key-never-sent-to-provider");
    await until(() => settings.auth.get(id!).status !== "pending");
    assert.equal(settings.auth.get(id).status, "complete");
    const stored = JSON.parse(readFileSync(join(dir, "auth.json"), "utf8"));
    assert.equal(stored.openai.key, "test-key-never-sent-to-provider");
    const restored = await new PiProviderSettings(dir).list();
    assert.equal(restored.find((item) => item.id === "openai")?.credentialType, "api_key");
    assert.equal(JSON.stringify([...restored, settings.auth.get(id)]).includes("test-key-never"), false);
  } finally {
    if (id) settings.auth.cancel(id);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("供应商认证拒绝外部页面来源，兼容桌面与本机开发来源", () => {
  for (const origin of [undefined, "http://localhost:5175", "http://127.0.0.1:8011", "http://[::1]:5175", "https://tauri.localhost", "tauri://localhost"]) assert.equal(isLocalProviderOrigin(origin), true);
  for (const origin of ["null", "https://example.com", "https://localhost.example.com", "file://localhost"]) assert.equal(isLocalProviderOrigin(origin), false);
});

test("拒绝跨步骤、非法选项和重复登录；取消不保存并清除 prompt", async () => {
  let changed = 0;
  const auth = new ProviderAuthSessions(async (_provider, _type, interaction) => {
    await interaction.prompt({ type: "select", message: "选择", options: [{ id: "one", label: "One" }] });
    await interaction.prompt({ type: "secret", message: "凭据" });
  }, () => changed++);
  const view = auth.start("example", "oauth");
  assert.throws(() => auth.start("example", "oauth"));
  assert.throws(() => auth.answer(view.id, "other-step", "one"));
  assert.throws(() => auth.answer(view.id, view.prompt!.id, "invalid"));
  auth.answer(view.id, view.prompt!.id, "one");
  await until(() => auth.get(view.id).prompt?.type === "secret");
  auth.cancel(view.id); await delay(0);
  assert.equal(auth.get(view.id).status, "cancelled");
  assert.equal(auth.get(view.id).prompt, undefined);
  assert.equal(changed, 0);
});

test("SDK 失败不回显输入；认证超时会终止等待", async () => {
  const failed = new ProviderAuthSessions(async () => { throw new Error("sensitive-value"); }, () => {});
  const failure = failed.start("example", "api_key"); await delay(0);
  assert.equal(failed.get(failure.id).status, "failed");
  assert.equal(JSON.stringify(failed.get(failure.id)).includes("sensitive-value"), false);
  const auth = new ProviderAuthSessions(async (_provider, _type, interaction) => {
    await interaction.prompt({ type: "manual_code", message: "回调" });
  }, () => assert.fail("不应保存"), 10);
  const view = auth.start("example", "oauth");
  await until(() => auth.get(view.id).status === "cancelled");
  assert.equal(auth.get(view.id).prompt, undefined);
});
