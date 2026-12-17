/* 在调用方配置的设备网关上读取有界 JSON 遥测，适用于网线与 Wi-Fi。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import type { RobotTelemetrySource } from "./types.ts";

export interface HttpRobotTelemetryOptions {
  medium: RobotTelemetrySource["medium"];
  endpoint: string;
  timeoutMs?: number;
  /** 非回环 HTTP 仅用于调用方明确选定的受信网段。 */
  allowInsecureHttp?: boolean;
  /** 此凭据仅发送到 HTTPS 设备网关，由宿主管理。 */
  bearerToken?: string;
  /** 将已有网关的 JSON 投影为机器人适配器的统一帧。 */
  decode?: (payload: unknown) => unknown;
}

const responseLimitBytes = 64 * 1024;

function robotEndpoint({ endpoint, allowInsecureHttp, bearerToken }: HttpRobotTelemetryOptions): URL {
  let url: URL;
  try { url = new URL(endpoint); }
  catch { throw new Error("ROBOT_GATEWAY_INVALID_ENDPOINT"); }
  const loopback = /^(127\.\d+\.\d+\.\d+|\[::1\]|localhost)$/.test(url.hostname);
  const permitted = url.protocol === "https:" ||
    (url.protocol === "http:" && (loopback || allowInsecureHttp === true) && bearerToken === undefined);
  if (!permitted || url.username || url.password || url.hash) throw new Error("ROBOT_GATEWAY_INVALID_ENDPOINT");
  if (bearerToken !== undefined && (!bearerToken || bearerToken.length > 4096 || /[^\x21-\x7e]/.test(bearerToken))) {
    throw new Error("ROBOT_GATEWAY_INVALID_TOKEN");
  }
  return url;
}

async function discardResponse(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => {});
}

async function readGatewayJson(response: Response): Promise<unknown> {
  const mime = response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (mime !== "application/json" && !mime?.endsWith("+json")) {
    await discardResponse(response);
    throw new Error("ROBOT_GATEWAY_INVALID_RESPONSE");
  }
  if (Number(response.headers.get("content-length")) > responseLimitBytes) {
    await discardResponse(response);
    throw new Error("ROBOT_GATEWAY_RESPONSE_TOO_LARGE");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("ROBOT_GATEWAY_INVALID_RESPONSE");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let body = "";
  let bytes = 0;
  try {
    for (;;) {
      const result = await reader.read().catch(() => { throw new Error("ROBOT_GATEWAY_UNREACHABLE"); });
      if (result.done) break;
      bytes += result.value.byteLength;
      if (bytes > responseLimitBytes) throw new Error("ROBOT_GATEWAY_RESPONSE_TOO_LARGE");
      try { body += decoder.decode(result.value, { stream: true }); }
      catch { throw new Error("ROBOT_GATEWAY_INVALID_RESPONSE"); }
    }
    try { return JSON.parse(body + decoder.decode()) as unknown; }
    catch { throw new Error("ROBOT_GATEWAY_INVALID_RESPONSE"); }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

/** 从已配置的网关读取遥测，网卡选择沿用宿主系统的路由。 */
export function createHttpRobotTelemetrySource(options: HttpRobotTelemetryOptions): RobotTelemetrySource {
  const url = robotEndpoint(options);
  const { medium, decode, bearerToken, timeoutMs = 1500 } = options;
  if (medium !== "ethernet" && medium !== "wifi") throw new Error("ROBOT_GATEWAY_INVALID_MEDIUM");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 5000) throw new Error("ROBOT_GATEWAY_INVALID_TIMEOUT");
  const headers: Record<string, string> = { Accept: "application/json" };
  if (bearerToken) headers.Authorization = `Bearer ${bearerToken}`;
  return Object.freeze({
    medium,
    async read(signal: AbortSignal): Promise<unknown> {
      const timeout = AbortSignal.timeout(timeoutMs);
      const combined = AbortSignal.any([signal, timeout]);
      try {
        const response = await fetch(url, { method: "GET", headers, signal: combined, credentials: "omit", cache: "no-store", redirect: "manual" })
          .catch(() => { throw new Error("ROBOT_GATEWAY_UNREACHABLE"); });
        if (response.status !== 200) {
          await discardResponse(response);
          if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) throw new Error("ROBOT_GATEWAY_REDIRECT");
          if (response.status === 401 || response.status === 403) throw new Error("ROBOT_GATEWAY_ACCESS_DENIED");
          throw new Error("ROBOT_GATEWAY_HTTP_ERROR");
        }
        const payload = await readGatewayJson(response);
        try { return decode ? decode(payload) : payload; }
        catch { throw new Error("ROBOT_GATEWAY_DECODE_FAILED"); }
      } catch (error) {
        if (signal.aborted) throw new Error("ROBOT_GATEWAY_CANCELLED");
        if (timeout.aborted) throw new Error("ROBOT_GATEWAY_TIMEOUT");
        throw error;
      }
    },
  });
}
