/* 在独立目录启动供公开接口验收的临时 Server。
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// 读取子进程实际绑定的端口，避免并行测试间先探测后占用的竞争。
function waitForPort(proc) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Server 启动超时")), 30000);
    let stdout = "";
    let error = "Server 未就绪";
    proc.stderr.setEncoding("utf8");
    proc.stderr.on("data", message => {
      if (message.includes("数据目录已由其他服务接管")) error = "数据目录已由其他服务接管";
      else process.stderr.write(message);
    });
    proc.once("error", reason => { clearTimeout(timer); reject(reason); });
    proc.once("close", () => { clearTimeout(timer); reject(new Error(error)); });
    proc.stdout.on("data", chunk => {
      stdout = (stdout + chunk.toString()).slice(-4096);
      const ready = stdout.match(/PI_SERVER_READY (\d+)\r?\n/);
      if (ready) { clearTimeout(timer); resolve(Number(ready[1])); }
    });
  });
}

/** 在独立项目内启动 Server，返回 HTTP 与正常关闭、强制终止操作。 */
export async function start(root, provider, alternate, home = root) {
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
  return startIsolated(root, cwd, agent, [], { YUNFENG_RUNTIME_HOME: home });
}

/** 明确授权的真实验收只使用原配置，目录和进程均独立。 */
export function startLive(root) {
  const agent = process.env.YUNFENG_AGENT_DIR;
  if (!agent) throw Error("需明确指定本机模型配置目录");
  const locks = ["auth.json", "settings.json", "models.json"].map(name => "--allow-fs-write=" + join(agent, name + ".lock"));
  return startIsolated(root, join(root, "A"), agent, [
    "--permission", "--allow-fs-read=*", "--allow-fs-write=" + root, ...locks,
    "--allow-worker", "--allow-child-process", "--allow-addons",
  ], { YUNFENG_ENV_FILE: join(root, ".env"), TMPDIR: root, TEMP: root, TMP: root });
}

async function startIsolated(root, cwd, agent, flags = [], env = {}) {
  const proc = spawn(
    process.execPath,
    [
      ...flags,
      "--import",
      import.meta.resolve("tsx"),
      fileURLToPath(new URL("../src/index.ts", import.meta.url)),
      "--port",
      "0",
    ],
    {
      cwd,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        ...env,
        YUNFENG_AGENT_DIR: agent,
        YUNFENG_RUNTIME_HOME: env.YUNFENG_RUNTIME_HOME ?? root,
        YUNFENG_DATA_DIR: join(root, "data"),
      },
    },
  );
  async function terminate(signal) {
    if (!proc.pid || proc.exitCode !== null || proc.signalCode) return;
    const done = once(proc, "exit");
    proc.kill(signal);
    await done;
  }
  const stop = () => terminate("SIGTERM");
  const crash = () => terminate("SIGKILL");
  let url;
  async function api(path, body, method = body ? "POST" : "GET") {
    const res = await fetch(url + "/api/" + path, {
      method,
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(20000),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(res.status + " " + JSON.stringify(data.error));
    return data;
  }
  try {
    url = "http://127.0.0.1:" + await waitForPort(proc);
    await api("health");
    return { api, stop, cwd, pid: proc.pid, url, crash };
  } catch (error) {
    await crash();
    throw error;
  }
}
