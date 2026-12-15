// 会话工具组装与权限筛选，硬件工具不得隐式加入受限工具集。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import type { AgentSession } from "./sdk.js";
import { nativeTerminalTools } from "./terminal-tool.js";
import { nativeComponentTools } from "./component-tool.js";
import { nativeHardwareTools } from "./hardware-tool.js";

const CODING_TOOL_NAMES = ["read", "bash", "edit", "write", "grep", "find", "ls"];

export function withExtensionTools(session: AgentSession, toolNames: string[]): string[] {
  if (toolNames.length === 0) return [];
  const codingToolNames = new Set(CODING_TOOL_NAMES);
  const extensionToolNames = session
    .getAllTools()
    .map((t) => t.name)
    .filter((name) => !codingToolNames.has(name) && name !== "app_hardware");
  return [...new Set([...toolNames, ...extensionToolNames])];
}

export function sessionTools(cwd:string, session:()=>string, names?:string[]) {
  const customTools=[...nativeTerminalTools(cwd),...nativeComponentTools(),...nativeHardwareTools(session,undefined,names)];
  return names?.length===0 ? {customTools,tools:[]} : {customTools};
}
