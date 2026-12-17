// 按本机活动的启动和回执时间计量，等待任务不消耗执行时间。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import type { Activity } from "./activity.js";

export const MODEL_TIMEOUT_MS = 120_000;
export const JOB_TIMEOUT_MS = 30 * 60_000;

export interface Measurement {
  used: number;
  reserved: number;
  unknown: number;
}

function allowance(kind: Activity["kind"]) {
  return kind === "model" ? MODEL_TIMEOUT_MS : JOB_TIMEOUT_MS;
}

export function activeTime(activity: Activity): Measurement {
  const reserve = allowance(activity.kind);
  if (activity.status === "running") return { used: 0, reserved: reserve, unknown: 0 };
  const ms = Date.parse(activity.completedAt ?? "") - Date.parse(activity.startedAt);
  if (activity.status === "unknown" || !Number.isFinite(ms) || ms < 0) {
    return { used: 0, reserved: 0, unknown: reserve };
  }
  return { used: ms, reserved: 0, unknown: 0 };
}

export function measure(rows: Measurement[], limit?: number) {
  let used = 0, reserved = 0, unknown = 0;
  for (const row of rows) {
    used += row.used;
    reserved += row.reserved;
    unknown += row.unknown;
  }
  const remaining = limit === undefined ? undefined : Math.max(0, limit - used - reserved - unknown);
  return { limit, used, reserved, unknown, remaining };
}

export function activeUsage(rows: { kind: Activity["kind"]; activeMs?: Measurement }[], limit?: number) {
  return measure(rows.map(row => row.activeMs ?? { used: 0, reserved: 0, unknown: allowance(row.kind) }), limit);
}

export interface JobCharge extends Activity {
  jobId: string;
  retryOf?: string;
  stepIndex?: number;
  plannedWrites?: number[];
}

/** 只计算独立工作文件的 UTF-8 载荷，不声称能计量外部命令的磁盘开销。 */
export function plannedWrites(steps?: readonly { action: string; content?: string }[]) {
  if (!steps) return;
  const result: number[] = [];
  for (const step of steps) {
    if (step.action === "read_file") result.push(0);
    else if (step.action === "write_file" && typeof step.content === "string") result.push(Buffer.byteLength(step.content));
    else return;
  }
  return result;
}

export function fileReceipts(rows: readonly JobCharge[]) {
  const files = new Map<string, JobCharge>();
  for (const row of rows) {
    if (row.kind === "file") files.set(row.jobId + ":" + row.stepIndex, row);
  }
  return files;
}

function chargeFile(job: JobCharge, file?: JobCharge): keyof Measurement | undefined {
  if (file?.status === "failed") return;
  if (!file && (job.status === "failed" || job.status === "cancelled")) return;
  if (file?.status === "succeeded" && file.receipt) return "used";
  if (job.status === "running" && (!file || file.status === "running")) return "reserved";
  return "unknown";
}

export function written(job: JobCharge, files: ReadonlyMap<string, JobCharge>): Measurement | undefined {
  if (!job.plannedWrites) return;
  const total: Measurement = { used: 0, reserved: 0, unknown: 0 };
  for (const [index, bytes] of job.plannedWrites.entries()) {
    const field = chargeFile(job, files.get(job.jobId + ":" + index));
    if (field) total[field] += bytes;
  }
  return total;
}

type WriteRow = { kind: Activity["kind"]; writeBytes?: Measurement };

/** 作业有终态不证明其外部写入量已知。跨周期仅释放已核实的旧字节。 */
export function writeUsage(rows: WriteRow[], current: WriteRow[], limit?: number) {
  const jobs = rows.filter(row => row.kind === "job");
  const period = new Set(current);
  const measured = jobs.flatMap(row => {
    if (!row.writeBytes) return [];
    return period.has(row) ? row.writeBytes : { ...row.writeBytes, used: 0 };
  });
  const summary = measure(measured, limit);
  const unboundedAttempts = jobs.length - measured.length;
  if (unboundedAttempts && limit !== undefined) summary.remaining = 0;
  return { ...summary, unboundedAttempts };
}
