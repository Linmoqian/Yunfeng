/* 在独立目录启动供公开接口验收的临时 Server。
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

export async function start(root, provider, alternate) {
  const agent = join(root, "agent"),
    cwd = join(root, "A");
  for (const dir of [agent, cwd, join(root, "B")]) mkdirSync(dir, { recursive: true });
  if (provider) {
    writeFileSync(join(agent, "models.json"), JSON.stringify({ providers: { local: provider, alternate } }));
    writeFileSync(
      join(agent, "settings.json"),
      JSON.stringify({
        defaultTools: [],
        defaultThinkingLevel: "off",
        retry: { enabled: false },
        compaction: { enabled: false },
      }),
    );
  }
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const proc = spawn(
    process.execPath,
    [
      "--import",
      import.meta.resolve("tsx"),
      fileURLToPath(new URL("../src/index.ts", import.meta.url)),
      "--port",
      String(port),
    ],
    {
      cwd,
      windowsHide: true,
      stdio: ["ignore", "ignore", "inherit"],
      env: {
        ...process.env,
        YUNFENG_AGENT_DIR: agent,
        YUNFENG_RUNTIME_HOME: root,
        YUNFENG_DATA_DIR: join(root, "data"),
      },
    },
  );
  async function stop() {
    if (proc.exitCode !== null || proc.signalCode) return;
    const done = once(proc, "exit");
    proc.kill();
    await done;
  }
  async function api(path, body, method = body ? "POST" : "GET") {
    const res = await fetch("http://127.0.0.1:" + port + "/api/" + path, {
      method,
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(20000),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(res.status + " " + JSON.stringify(data.error));
    return data;
  }
  for (let n = 0; n < 150 && proc.exitCode === null; n++) {
    if (await api("health").catch(() => null)) return { api, stop, cwd };
    await sleep(100);
  }
  await stop();
  throw Error("Server 未就绪");
}
