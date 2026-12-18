// 仅在本机申请系统或浏览器提醒，禁止把申请成功表述为已送达。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import type { TaskState } from "./types";
import { isTauriRuntime } from "./platform";

const ENABLED_KEY = "yf-notifications-enabled";

export function loadNotificationsEnabled(storage: Storage = localStorage): boolean {
  return storage.getItem(ENABLED_KEY) === "1";
}

export function saveNotificationsEnabled(enabled: boolean, storage: Storage = localStorage): void {
  storage.setItem(ENABLED_KEY, enabled ? "1" : "0");
}

/** 浏览器 Web Notification 是否可用。 */
export function webNotificationSupported(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

async function webPermission(): Promise<NotificationPermission> {
  if (!webNotificationSupported()) return "denied";
  return Notification.permission;
}

/** 请求系统通知权限：Tauri 走插件，浏览器走 Web Notification。 */
export async function requestNotificationPermission(): Promise<boolean> {
  if (isTauriRuntime()) {
    try {
      const permission = await requestPermission();
      return permission === "granted";
    } catch {
      return false;
    }
  }
  if (!webNotificationSupported()) return false;
  const permission = await Notification.requestPermission();
  return permission === "granted";
}

/** 当前是否已获得通知权限。 */
export async function notificationPermissionGranted(): Promise<boolean> {
  if (isTauriRuntime()) {
    try {
      return await isPermissionGranted();
    } catch {
      return false;
    }
  }
  return (await webPermission()) === "granted";
}

/** 发送一条本地通知；未开启或未授权时静默跳过。 */
export async function notify(title: string, body: string): Promise<boolean> {
  if (!loadNotificationsEnabled()) return false;
  try {
    if (!(await notificationPermissionGranted())) return false;
    if (isTauriRuntime()) {
      sendNotification({ title, body });
    } else if (webNotificationSupported()) {
      new Notification(title, { body });
    } else {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export interface TaskNotice {
  title: string;
  body: string;
  priority: 0 | 1 | 2 | 3 | 4;
}

/** 只根据电脑端已知事实分级，核对和失败优先于等待与完成。 */
export function taskTransitionNotice(task: TaskState): TaskNotice | null {
  const label = task.title || "未命名任务";
  if (task.runtime?.actual === "reconciling") return { priority: 0, title: "结果待核对", body: label };
  switch (task.status) {
    case "failed": return { priority: 1, title: "任务失败", body: label };
    case "waiting_approval": return { priority: 2, title: "任务等待审批", body: label };
    case "waiting_input": return { priority: 3, title: "任务等待输入", body: label };
    case "completed": return { priority: 4, title: "任务已完成", body: label };
    default: return null;
  }
}
