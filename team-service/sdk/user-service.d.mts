// Node 调用方只向成员 SDK 暴露受控的本机请求证明。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import type { TeamServiceProof } from "./src/types.ts";

/** 使用显式的本机私有目录。无效或无法核验的服务拒绝签名。 */
export function userServiceProof(dataDir: string): TeamServiceProof;
