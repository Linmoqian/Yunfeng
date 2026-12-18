// 按声明的时区计算预算周期，在途和未知尝试始终占用额度。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian

export interface BudgetPeriod {
  unit: "minute" | "day" | "month";
  timeZone: string;
}

function formatter(timeZone: string) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    hourCycle: "h23", timeZoneName: "shortOffset",
  });
}

export function parsePeriod(input: Record<string, unknown>): BudgetPeriod | undefined {
  const { unit, timeZone } = input;
  if (Object.keys(input).length !== 2 || typeof timeZone !== "string" || !timeZone) return;
  if (unit !== "minute" && unit !== "day" && unit !== "month") return;
  try {
    return { unit, timeZone: formatter(timeZone).resolvedOptions().timeZone };
  } catch {
    return;
  }
}

function periodKey(format: Intl.DateTimeFormat, period: BudgetPeriod, time: Date) {
  const data = Object.fromEntries(format.formatToParts(time).map(item => [item.type, item.value]));
  const month = data.year + "-" + data.month;
  if (period.unit === "month") return month;
  const day = month + "-" + data.day;
  if (period.unit === "day") return day;
  // 夏令时结束时同一地方分钟可能出现两次，偏移量区分两次真实时间。
  return day + "T" + data.hour + ":" + data.minute + " " + data.timeZoneName;
}

export function budgetWindow<T extends { status: string; startedAt: string }>(entries: T[], period?: BudgetPeriod) {
  if (!period) return { current: entries, window: undefined };
  const format = formatter(period.timeZone);
  const key = periodKey(format, period, new Date());
  const current = entries.filter(entry => entry.status !== "settled" || !entry.startedAt
    || periodKey(format, period, new Date(entry.startedAt)) === key);
  return { current, window: { ...period, key } };
}
