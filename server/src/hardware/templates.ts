// 对单次发送内容进行严格解析，授权账本只保留规范化摘要。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { createHash } from "node:crypto";

export function templateDigest(action: unknown, value: unknown): string | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const {baud,hex} = value as Record<string,unknown>;
  if (typeof hex !== "string" || !/^(?:[a-fA-F0-9]{2}){1,256}$/.test(hex)) return;
  const bytes = hex.toLowerCase();
  let frame;
  if (action === "uart.send") {
    if (typeof baud !== "number" || !Number.isSafeInteger(baud) || baud < 300 || baud > 4000000
      || Object.keys(value).length !== 2) return;
    frame = {action,baud,bytes};
  } else if (action === "can.send") {
    const {bitrate,extended,canId} = value as Record<string,unknown>;
    if (typeof bitrate !== "number" || ![125000,250000,500000,1000000].includes(bitrate)
      || typeof extended !== "boolean" || typeof canId !== "number" || !Number.isSafeInteger(canId)
      || canId < 0 || canId > (extended ? 0x1fffffff : 0x7ff)
      || bytes.length > 16 || Object.keys(value).length !== 4) return;
    frame = {action,bitrate,extended,canId,bytes};
  } else return;
  return createHash("sha256").update(JSON.stringify(frame)).digest("hex");
}
