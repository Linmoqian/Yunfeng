/* 演示电脑的成员和任务分工，仅在本次使用期间保留
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { useState } from "react";
import type { DemoComputer, DemoId } from "./computers";

export interface Member {
  name: string;
  kind: "human" | "agent";
  role: string;
}

const members: Record<DemoId, Member[]> = {
  office: [
    { name: "林舟", kind: "human", role: "项目负责人" },
    { name: "开发助手", kind: "agent", role: "前端开发" },
    { name: "测试助手", kind: "agent", role: "测试与验证" },
  ],
  studio: [
    { name: "陈禾", kind: "human", role: "设计负责人" },
    { name: "设计助手", kind: "agent", role: "视觉设计" },
    { name: "排版助手", kind: "agent", role: "版式与交付" },
  ],
};

export interface DemoTeam {
  members: Member[];
  owner: (taskId: string) => string;
  assign: (taskId: string, name: string) => void;
}

export function useDemoTeam(pc: DemoComputer | null): DemoTeam | undefined {
  // 演示任务 ID 带电脑前缀，切换电脑后仍可找回各自的分工。
  const [changes, setChanges] = useState<Record<string, string>>({});
  if (!pc) return;
  return {
    members: members[pc.id],
    owner: id => changes[id] ?? pc.initialOwners.get(id) ?? "",
    assign: (id, name) => setChanges(previous => ({ ...previous, [id]: name })),
  };
}
