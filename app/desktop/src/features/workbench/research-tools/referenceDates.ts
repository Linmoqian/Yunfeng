/* 从书目出处读取明确标注的日期并排序，保留旧文献的收纳顺序。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import type { Reference } from "./model";

export type ReferenceOrder = "collection" | "publicationOldest" | "publicationNewest";

export const REFERENCE_DATE_LABELS = ["正式发表", "预印本公开", "收录"] as const;
type DateLabel = typeof REFERENCE_DATE_LABELS[number];
type ReferenceDates = Partial<Record<DateLabel, string>>;

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(value)) return false;

  const [year, month, day] = value.split("-").map(Number);
  if (!year || (month !== undefined && (month < 1 || month > 12))) return false;
  if (day === undefined) return true;

  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day >= 1 && day <= daysInMonth[month - 1];
}

function readReferenceDates(citation: string): ReferenceDates {
  const dates: ReferenceDates = {};
  const unclear = new Set<DateLabel>();

  for (const part of citation.split(/[;；\n]/)) {
    const match = part.trim().match(/^(正式发表|预印本公开|收录)\s*[:：]\s*(.*)$/);
    if (!match) continue;

    const label = match[1] as DateLabel;
    const date = match[2].trim();
    if (!isCalendarDate(date) || (dates[label] !== undefined && dates[label] !== date)) {
      unclear.add(label);
      delete dates[label];
    } else if (!unclear.has(label)) {
      dates[label] = date;
    }
  }
  return dates;
}

export function orderReferences(references: readonly Reference[], order: ReferenceOrder) {
  const rows = references.map((reference) => ({ reference, dates: readReferenceDates(reference.citation) }));
  if (order === "collection") return rows;

  const direction = order === "publicationOldest" ? 1 : -1;
  return rows.sort((first, second) => {
    const a = first.dates.正式发表;
    const b = second.dates.正式发表;
    if (a === b) return 0;
    if (!a) return 1;
    if (!b) return -1;
    // ISO 日期保持已知精度。同一日期的文献沿用原收纳顺序。
    return (a < b ? -1 : 1) * direction;
  });
}
