/* 团队成员公共契约；类型与执行权限独立，实体机器人具有设备专属信息。
 * Created on 2026-12-17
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
/** 程序声明的可发现能力及其资源，写权限由执行宿主另行校验。 */
export interface ProgramCatalog {
  version: string;
  capabilities: { id: string; effect: "read" | "write"; cancellable: boolean }[];
  resources: { id: string; kind: string; capabilities: string[] }[];
}
export interface ProgramInstance {
  nodeId: string;
  memberId: string;
  presence: MemberPresence;
  available: boolean;
  catalog: ProgramCatalog | null;
}
export interface MemberObservation {
  presence: MemberPresence[];
  identity: MemberIdentity;
  children: MemberIdentity[];
  messages: { id: string; memberId: string; name: string; text: string; createdAt: number }[];
  files: { id: string; memberId: string; name: string; size: number; sha256: string }[];
  boards: { memberId: string; announcement: string; links: { title: string; url: string }[] }[];
}
export interface TeamExpert {
  memberId: string;
  nodeId: string;
  name: string;
  kind: MemberKind;
  available: boolean;
  observedAt: number | null;
  declared: string[];
  verified: { capability: string; verifiedAt: string; receipt: string }[];
}
export interface TeamTerms {
  delegation?: { maxDepth: number; maxTasks: number };
  resource?: { key: string; mode: "read" | "write"; isolated?: boolean; readonly base?: string; readonly revision?: string };
  purpose: string;
  cost: number;
  requirement: string;
  expiresAt: number;
  reviewerId?: string;
}
export interface TeamChange { taskId: string; requestId: string }
export interface TeamExecution extends TeamChange { executionId: string; generation: number }
export interface TeamResult {
  capability: "material.sha256" | "assignment.sha256";
  files: Array<{ id: string; sha256: string; bytes: number; lines: number }>;
}
export type TeamTaskRequest =
  | { action: "directory"; capability?: string }
  | { action: "material"; taskId: string; materialId: string }
  | ({ action: "accept"; revision?: string } & TeamChange)
  | ({ action: "reject" | "cancel"; reason: string } & TeamChange)
  | ({ action: "negotiate"; cost: number; reason: string } & TeamChange)
  | ({ action: "confirm"; offerId: string } & TeamChange)
  | ({ action: "execute" | "deliver" | "receive" } & TeamExecution)
  | ({ action: "handoff"; nextMemberId: string; reason: string } & TeamExecution)
  | ({ action: "review"; decision: "approve" | "reject"; evidence: string } & TeamExecution)
  | ({ action: "openIssue"; topic: string; materialIds: string[]; deadline: number } & TeamExecution)
  | ({ action: "comment"; issueId: string; position: string; evidence: string } & TeamExecution)
  | ({ action: "escalate"; issueId: string; reason: string } & TeamExecution)
  | ({ action: "conclude"; issueId: string; conclusion: string; responsibleId: string; deadline: number } & TeamExecution)
  | ({ action: "propose"; materials?: { name: string; text: string }[];
    parentTaskId?: string; materialIds?: string[] } & TeamChange & TeamTerms);
export interface TeamReceipt {
  mergedSha256?: string;
  sourceReceipt?: string;
  late?: true; executionId?: string; generation?: number;
  id: string; requestId: string; memberId: string; action: string; digest: string; at: string;
  evidence?: string; decision?: "approve" | "reject";
}
export interface TeamOrder {
  ancestry?: { taskId: string; executionId: string; generation: number }[];
  previousIssues?: NonNullable<TeamOrder["issue"]>[];
  issue?: {
    supersededBy?: string;
    escalation?: { reason: string; by: string; to: string; at: string };
    kind?: "meeting" | "dispute";
    id: string; topic: string; materialIds: string[]; participants: string[]; deadline: number;
    notes: { memberId: string; evidence: string; position: string; at: string }[];
    conclusion?: string; responsibleId?: string;
  };
  assignmentId: string; memberId: string; nodeId: string; status: string;
  execution?: { id: string; ownerId: string; generation: number; result?: TeamResult };
  proposal: TeamTerms & { managerId: string; teamId: string; revision?: string; materials: { id: string; name: string }[] };
}
export type TeamTaskResult<T = TeamTaskRequest> = T extends { action: "directory" }
  ? { members: TeamExpert[] }
  : T extends { action: "material" } ? { materialId: string; text: string }
  : T extends { action: "deliver" } ? { taskId: string; assignment?: TeamOrder; receipt: TeamReceipt; duplicate: boolean }
  : { taskId: string; assignment: TeamOrder; receipt: TeamReceipt; duplicate: boolean };

/** 受信主窗口或本机进程对本次请求签名。服务不可核验时不允许匿名重试。 */
export type TeamServiceProof = (request: {
  method: "POST"; path: "/api/runtime/team"; body: string;
}) => Promise<{ port: number; proof: string } | null>;

export interface MemberTransport {
  teamTask?(server: string, request: TeamTaskRequest): Promise<TeamTaskResult>;
  /** 使用当前成员的凭据调用节点；认证、授权、超时和业务失败均拒绝 Promise。 */
  call<T>(input: Record<string, unknown>): Promise<T>;
}
/** 成员直接依赖的业务边界；实现方只返回结果，不持有或回调上层成员。 */
export interface MemberService {
  teamTask?(server: string, request: TeamTaskRequest): Promise<TeamTaskResult>;
  programs?(): Promise<ProgramInstance[]>;
  publishProgram?(catalog: ProgramCatalog): Promise<{memberId: string}>;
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
