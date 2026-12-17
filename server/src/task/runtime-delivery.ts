// 将本机投递请求限定到所属任务和公开检查点。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { json, type RouteResult } from "../routes.js";
import { deliver, DeliveryConflict, type DeliveryCommand } from "../runtime/storage/delivery.js";
import { getTaskContext } from "./task-context.js";

function validId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
}

function receipt(body: Record<string, unknown>, consumer: string): DeliveryCommand | undefined {
  const { action, eventId, claimId, cycle } = body;
  if (!validId(eventId)) return;
  if (action === "replay" && typeof cycle === "number" && Number.isSafeInteger(cycle) && cycle > 0) {
    return { action, consumer, eventId, cycle };
  }
  if ((action === "ack" || action === "fail") && validId(claimId)) return { action, consumer, eventId, claimId };
}

function parse(body: Record<string, unknown>): DeliveryCommand | undefined {
  if (!body || Array.isArray(body)) return;
  const { consumer, action } = body;
  if (typeof consumer !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(consumer)) return;
  if (action === "subscribe" || action === "claim") return { action, consumer };
  return receipt(body, consumer);
}

const errors = {
  runtime_not_found: [404, "当前任务没有可消费的检查点"],
  invalid_delivery: [400, "请核对投递命令和消费者标识"],
  consumer_not_found: [404, "请先订阅此任务"],
  consumer_limit: [429, "此任务的消费者数量已达上限"],
  stale_delivery: [409, "投递位置或凭据已变化，请刷新订阅状态"],
} as const;

function problem(code: keyof typeof errors) {
  const [status, message] = errors[code];
  return json({ error: { code, message, retryable: false } }, status);
}

/** 已通过本机来源检查的请求在此验证任务及消费命令。 */
export function deliveryRequest(method: string, taskId: string, body: Record<string, unknown>): RouteResult {
  const { store } = getTaskContext();
  if (!store.get(taskId)?.runtime) return problem("runtime_not_found");
  const request = method === "GET" ? { action: "list" } as const : method === "POST" && parse(body);
  if (!request) return problem("invalid_delivery");
  try {
    return json(deliver(store.checkpoints, taskId, request));
  } catch (error) {
    if (error instanceof DeliveryConflict) return problem(error.code);
    throw error;
  }
}
