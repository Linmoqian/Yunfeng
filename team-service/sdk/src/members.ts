/* 人类、Agent 与普通程序继承同一成员父类；助手信息来自服务端身份铭牌。
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { TeamMember } from "./TeamMember.ts";
import type { AssistantInfo, MemberService, ProgramCatalog } from "./types.ts";
export class HumanMember extends TeamMember { protected readonly kind = "human" as const; }
export class ProgramMember extends TeamMember {
  protected readonly kind = "program" as const;
  readonly #publish: MemberService["publishProgram"];
  constructor(id: string, service: MemberService) {
    super(id, service);
    this.#publish = service.publishProgram?.bind(service);
  }
  /** 向本机节点发布当前实例的完整目录。身份错误或服务不支持时拒绝。 */
  async publishProgram(catalog: ProgramCatalog): Promise<void> {
    if (!this.#publish) throw new Error("PROGRAM_DISCOVERY_UNAVAILABLE");
    await this.identity();
    const result = await this.#publish(catalog);
    if (result.memberId !== this.id) throw new Error("MEMBER_IDENTITY_MISMATCH");
  }
}
export class AgentMember extends TeamMember {
  protected readonly kind = "agent" as const;
  async assistantInfo(): Promise<AssistantInfo | null> { return (await this.identity()).profile.assistant; }
}
