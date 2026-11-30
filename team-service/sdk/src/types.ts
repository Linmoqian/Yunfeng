/* 团队成员公共契约；类型与执行权限独立，实体机器人具有设备专属信息。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
export type MemberKind = "human" | "agent" | "program" | "robot";
export type MemberAccess = "observer" | "contributor" | "editor";
export type RobotKind = "vehicle" | "drone" | "arm" | "other";
export type MemberActivity = "online" | "working" | "idle" | "offline";
export interface MemberPresence { memberId: string; status: MemberActivity | "unknown"; observedAt: number | null; expiresAt: number | null }
export interface AssistantInfo { model: string; provider: string; skills: string[] }
export interface RobotInfo { kind: RobotKind; model: string; capabilities: string[] }
export interface MemberProfile {
  name: string;
  kind: MemberKind;
  access: MemberAccess;
  summary: string;
  enabled: boolean;
  robotControl: boolean;
  assistant: AssistantInfo | null;
  robot: RobotInfo | null;
}
export interface MemberCard { id: string; nodeId: string; profile: MemberProfile }
export type MemberIdentity = Omit<MemberCard, "nodeId">;
export interface MemberObservation {
  presence: MemberPresence[];
  identity: MemberIdentity;
  children: MemberIdentity[];
  messages: { id: string; memberId: string; name: string; text: string; createdAt: number }[];
  files: { id: string; memberId: string; name: string; size: number; sha256: string }[];
  boards: { memberId: string; announcement: string; links: { title: string; url: string }[] }[];
}
export interface MemberTransport {
  /** 使用当前成员的凭据调用节点；认证、授权、超时和业务失败均拒绝 Promise。 */
  call<T>(input: Record<string, unknown>): Promise<T>;
}
/** 成员直接依赖的业务边界；实现方只返回结果，不持有或回调上层成员。 */
export interface MemberService {
  reportStatus(status: MemberActivity): Promise<MemberObservation>;
  identity(): Promise<MemberIdentity>;
  observe<T = MemberObservation>(): Promise<T>;
  children(): Promise<MemberIdentity[]>;
  sendMessage(text: string, id: string): Promise<unknown>;
  publishAnnouncement(announcement: string, links: { title: string; url: string }[]): Promise<unknown>;
  shareFile(name: string, bytes: Uint8Array): Promise<unknown>;
  readFile(id: string): Promise<unknown>;
  authorizeRobot(operation: string): Promise<void>;
}
export interface RobotTelemetry {
  connected: boolean;
  timestamp: string;
  emergencyStopped: boolean;
  batteryPercent?: number;
}

export type RobotLinkMedium = "ethernet" | "wifi";

export interface RobotTelemetrySource {
  readonly medium: RobotLinkMedium;
  /** 读取现有网关的最新设备快照。断开时实现方应停止在途读取。 */
  read(signal: AbortSignal): Promise<unknown>;
}

export interface GatewayRobotTelemetry extends RobotTelemetry {
  connected: true;
  deviceId: string;
  medium: RobotLinkMedium;
  mode: "hardware" | "simulation" | "unknown";
  /** SDK 完成读取的 UTC 时间。继承的 timestamp 是设备采样时间。 */
  receivedAt: string;
}

export type ArmJoint =
  | { name: string; kind: "revolute"; positionRadians: number }
  | { name: string; kind: "prismatic"; positionMeters: number };

export interface ArmTelemetry extends GatewayRobotTelemetry {
  kind: "arm";
  joints: ArmJoint[];
}

export interface VehicleCoordinates {
  frameId: string;
  xMeters: number;
  yMeters: number;
  zMeters?: number;
}

export interface VehicleTelemetry extends GatewayRobotTelemetry {
  kind: "vehicle";
  coordinates: VehicleCoordinates;
}

export type VehicleCommand = { action: "drive"; linearMetersPerSecond: number; angularRadiansPerSecond: number; durationMs: number };
export type ArmCommand = { action: "joints"; positionsRadians: number[]; maxRadiansPerSecond: number } | { action: "gripper"; widthMeters: number; maxForceNewtons: number };

export interface RobotAck { acknowledged: boolean; timestamp: string }
/** 真实硬件驱动负责核验设备限位、坐标系和安全联锁，并返回设备回执。 */
export interface RobotAdapter<Command, Telemetry extends RobotTelemetry = RobotTelemetry> {
  readonly readOnly?: true;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  telemetry(): Promise<Telemetry>;
  execute(command: Command): Promise<RobotAck>;
  emergencyStop(): Promise<RobotAck>;
}
