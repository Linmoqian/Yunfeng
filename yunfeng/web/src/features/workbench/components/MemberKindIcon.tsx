/* 团队表单、成员清单和关系图共用身份图标。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { Bot, Cog, Cpu, UserRound } from "lucide-react";
import type { MemberKind } from "../services/collaborationService";

const icons = { human: UserRound, agent: Bot, program: Cpu, robot: Cog };

export function MemberKindIcon({ kind, size = 16 }: { kind: MemberKind; size?: number }) {
  const Icon = icons[kind];
  return <Icon aria-hidden="true" focusable="false" size={size} />;
}
