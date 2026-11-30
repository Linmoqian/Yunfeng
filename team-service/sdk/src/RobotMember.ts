/* 实体机器人基类；真实驱动通过适配器注入，每次控制前重新核验后端授权。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { TeamMember } from "./TeamMember.ts";
import type { MemberService, RobotAdapter, RobotKind, RobotTelemetry, RobotAck } from "./types.ts";

export abstract class RobotMember<Command, Telemetry extends RobotTelemetry = RobotTelemetry> extends TeamMember {
  protected readonly kind = "robot" as const;
  protected abstract readonly robotKind: RobotKind;
  readonly #adapter: RobotAdapter<Command, Telemetry>;
  #readOnlyLinkEpoch = 0;
  constructor(id: string, service: MemberService, adapter: RobotAdapter<Command, Telemetry>) {
    super(id, service); this.#adapter = adapter;
  }
  private async authorize(operation: string): Promise<void> {
    const member = await this.identity();
    if (member.profile.robot?.kind !== this.robotKind) throw new Error("ROBOT_KIND_MISMATCH");
    await this.authorizeRobot(operation);
  }
  /** 只读链路继承遥测权限。控制适配器使用原有连接授权。 */
  async connect(): Promise<void> {
    const epoch = this.#readOnlyLinkEpoch;
    await this.authorize(this.#adapter.readOnly ? "telemetry" : "connect");
    this.checkReadOnlyLink(epoch);
    await this.#adapter.connect();
  }
  async disconnect(): Promise<void> {
    if (this.#adapter.readOnly) ++this.#readOnlyLinkEpoch;
    else await this.authorize("disconnect");
    await this.#adapter.disconnect();
  }
  async readTelemetry(): Promise<Telemetry> {
    const epoch = this.#readOnlyLinkEpoch;
    await this.authorize("telemetry");
    this.checkReadOnlyLink(epoch);
    return this.#adapter.telemetry();
  }
  private checkReadOnlyLink(epoch: number): void {
    if (epoch !== this.#readOnlyLinkEpoch) throw new Error("ROBOT_DISCONNECTED");
  }
  /** 持有控制适配器时，急停沿本地保护路径直接请求设备回执。 */
  async emergencyStop(): Promise<RobotAck> {
    if (this.#adapter.readOnly) throw new Error("ROBOT_READ_ONLY");
    const ack = await this.#adapter.emergencyStop();
    if (!ack.acknowledged) throw new Error("ROBOT_STOP_UNCONFIRMED");
    return ack;
  }
  protected async dispatch(operation: string, command: Command): Promise<RobotAck> {
    if (this.#adapter.readOnly) throw new Error("ROBOT_READ_ONLY");
    await this.authorize(operation);
    const telemetry = await this.#adapter.telemetry();
    if (!telemetry.connected || telemetry.emergencyStopped) throw new Error("ROBOT_NOT_READY");
    const age = Date.now() - Date.parse(telemetry.timestamp);
    if (!Number.isFinite(age) || age < -1000 || age > 2000) throw new Error("ROBOT_STALE_TELEMETRY");
    const ack = await this.#adapter.execute(command);
    if (!ack.acknowledged) throw new Error("ROBOT_COMMAND_REJECTED");
    return ack;
  }
  /** 子类限定本类硬件的指令；成功必须来自适配器的真实回执。 */
  abstract execute(command: Command): Promise<RobotAck>;
}
