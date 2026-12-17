/* 设备网关遥测适配，统一连接生命周期、身份校验、采样时序和单位。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import type {
  ArmCommand, ArmJoint, ArmTelemetry, GatewayRobotTelemetry, RobotAck, RobotAdapter,
  RobotLinkMedium, RobotTelemetrySource, VehicleCommand, VehicleCoordinates, VehicleTelemetry,
} from "./types.ts";

export type { RobotTelemetrySource } from "./types.ts";

interface AdapterOptions {
  deviceId: string;
  source: RobotTelemetrySource;
}

interface LinkSession<T> {
  controller: AbortController;
  ready: Promise<void>;
  pending?: Promise<T>;
  lastSample?: string;
}

type TelemetryFields = Record<string, unknown>;
type TelemetryKind = "arm" | "vehicle";
type ReadOnlyAdapter<C, T extends GatewayRobotTelemetry> = RobotAdapter<C, T> & { readonly readOnly: true };

const MAX_SAMPLE_AGE_MS = 2000;
const MAX_CLOCK_LEAD_MS = 1000;
const UTC_ISO_TIME = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?Z$/;

function invalidFrame(): never { throw new Error("ROBOT_INVALID_TELEMETRY"); }
function disconnected(): Error { return new Error("ROBOT_DISCONNECTED"); }

function fields(value: unknown): TelemetryFields {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalidFrame();
  return value as TelemetryFields;
}

function identifier(value: unknown): value is string {
  return typeof value === "string" && value.length <= 128 && /^[^\s\p{Cc}\p{Cf}]+$/u.test(value);
}

function finite(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return invalidFrame();
  return value;
}

function sample(value: unknown, now: number): { timestamp: string; order: string } {
  if (typeof value !== "string") return invalidFrame();
  const match = UTC_ISO_TIME.exec(value);
  if (!match) return invalidFrame();
  const fraction = (match[2] ?? "").padEnd(9, "0");
  const canonical = match[1] + "." + fraction.slice(0, 3) + "Z";
  const milliseconds = Date.parse(canonical);
  if (!Number.isFinite(milliseconds) || new Date(milliseconds).toISOString() !== canonical) return invalidFrame();

  const age = now - milliseconds;
  if (age < -MAX_CLOCK_LEAD_MS || age > MAX_SAMPLE_AGE_MS) throw new Error("ROBOT_STALE_TELEMETRY");
  return { timestamp: value, order: match[1] + "." + fraction };
}

function joints(value: unknown): ArmJoint[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 32) return invalidFrame();
  const names = new Set<string>();
  return Array.from(value, (raw): ArmJoint => {
    const joint = fields(raw);
    const name = joint.name;
    if (!identifier(name) || names.has(name)) return invalidFrame();
    names.add(name);
    if (joint.kind === "revolute" && !("positionMeters" in joint)) {
      return { name, kind: "revolute", positionRadians: finite(joint.positionRadians) };
    }
    if (joint.kind === "prismatic" && !("positionRadians" in joint)) {
      return { name, kind: "prismatic", positionMeters: finite(joint.positionMeters) };
    }
    return invalidFrame();
  });
}

function coordinates(value: unknown): VehicleCoordinates {
  const position = fields(value);
  if (!identifier(position.frameId)) return invalidFrame();
  return {
    frameId: position.frameId,
    xMeters: finite(position.xMeters),
    yMeters: finite(position.yMeters),
    ...("zMeters" in position ? { zMeters: finite(position.zMeters) } : {}),
  };
}

async function readWithAbort(source: RobotTelemetrySource, signal: AbortSignal): Promise<unknown> {
  if (signal.aborted) throw disconnected();
  let onAbort = () => {};
  const aborted = new Promise<never>((_, reject) => { onAbort = () => reject(disconnected()); });
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    // 推迟调用到会话登记完成。中断也能结束已调用但尚未响应的宿主读取。
    return await Promise.race([Promise.resolve().then(() => {
      if (signal.aborted) throw disconnected();
      return source.read(signal);
    }), aborted]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

class GatewayTelemetryAdapter<Command, Telemetry extends GatewayRobotTelemetry> implements RobotAdapter<Command, Telemetry> {
  readonly #deviceId: string;
  readonly #source: RobotTelemetrySource;
  readonly #medium: RobotLinkMedium;
  readonly #kind: TelemetryKind;
  readonly #decode: (frame: TelemetryFields, base: GatewayRobotTelemetry) => Telemetry;
  #session?: LinkSession<Telemetry>;

  constructor(options: AdapterOptions, kind: TelemetryKind, decode: (frame: TelemetryFields, base: GatewayRobotTelemetry) => Telemetry) {
    const { deviceId, source } = options;
    if (!identifier(deviceId)) throw new Error("ROBOT_INVALID_DEVICE_ID");
    if (typeof source?.read !== "function" || (source.medium !== "ethernet" && source.medium !== "wifi")) throw new Error("ROBOT_INVALID_LINK");
    this.#deviceId = deviceId;
    this.#source = source;
    this.#medium = source.medium;
    this.#kind = kind;
    this.#decode = decode;
  }

  get readOnly(): true { return true; }

  connect(): Promise<void> {
    if (this.#session) return this.#session.ready;
    const session: LinkSession<Telemetry> = { controller: new AbortController(), ready: Promise.resolve() };
    this.#session = session;
    session.ready = this.#read(session).then(
      () => undefined,
      (error: unknown) => {
        if (this.#session === session) this.#session = undefined;
        throw error;
      },
    );
    return session.ready;
  }

  async disconnect(): Promise<void> {
    const active = this.#session;
    this.#session = undefined;
    active?.controller.abort();
  }

  async telemetry(): Promise<Telemetry> {
    const session = this.#session;
    if (!session) throw disconnected();
    await session.ready;
    return this.#read(session);
  }

  async execute(_command: Command): Promise<RobotAck> { throw new Error("ROBOT_READ_ONLY"); }
  async emergencyStop(): Promise<RobotAck> { throw new Error("ROBOT_READ_ONLY"); }

  #read(session: LinkSession<Telemetry>): Promise<Telemetry> {
    if (!session.pending) {
      session.pending = this.#readFrame(session).finally(() => { session.pending = undefined; });
    }
    return session.pending;
  }

  async #readFrame(session: LinkSession<Telemetry>): Promise<Telemetry> {
    const signal = session.controller.signal;
    const raw = await readWithAbort(this.#source, signal);
    if (signal.aborted) throw disconnected();
    const frame = fields(raw);
    if (frame.deviceId !== this.#deviceId) throw new Error("ROBOT_DEVICE_MISMATCH");
    if (frame.kind !== this.#kind) throw new Error("ROBOT_KIND_MISMATCH");
    if (typeof frame.emergencyStopped !== "boolean" || ("valid" in frame && frame.valid !== true)) return invalidFrame();
    const mode = "mode" in frame ? frame.mode : "unknown";
    if (mode !== "hardware" && mode !== "simulation" && mode !== "unknown") return invalidFrame();
    const battery = "batteryPercent" in frame ? finite(frame.batteryPercent) : undefined;
    if (battery !== undefined && (battery < 0 || battery > 100)) return invalidFrame();

    const now = Date.now();
    const time = sample(frame.sampledAt, now);
    if (session.lastSample && time.order < session.lastSample) throw new Error("ROBOT_OUT_OF_ORDER_TELEMETRY");
    const telemetry = this.#decode(frame, {
      connected: true,
      deviceId: this.#deviceId,
      medium: this.#medium,
      mode,
      emergencyStopped: frame.emergencyStopped,
      timestamp: time.timestamp,
      receivedAt: new Date(now).toISOString(),
      ...(battery === undefined ? {} : { batteryPercent: battery }),
    });
    session.lastSample = time.order;
    return telemetry;
  }
}

/** 机械臂位置使用弧度或米。连接时校验指定设备的第一帧。 */
export function createArmTelemetryAdapter(options: AdapterOptions): ReadOnlyAdapter<ArmCommand, ArmTelemetry> {
  return new GatewayTelemetryAdapter(options, "arm", (frame, base) => ({ ...base, kind: "arm", joints: joints(frame.joints) }));
}

/** 车辆以网关声明的参考系提供米制坐标。连接时校验指定设备的第一帧。 */
export function createVehicleTelemetryAdapter(options: AdapterOptions): ReadOnlyAdapter<VehicleCommand, VehicleTelemetry> {
  return new GatewayTelemetryAdapter(options, "vehicle", (frame, base) => ({ ...base, kind: "vehicle", coordinates: coordinates(frame.coordinates) }));
}
