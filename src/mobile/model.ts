/** 手机端本地实体：字段与电脑端集合保持一致，方便直接导入。 */
export type MobilePlan = {
  id: string;
  title: string;
  plan_date: string;
  start_time: string | null;
  priority: "low" | "medium" | "high";
  status: "todo" | "doing" | "done";
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  deleted: 0 | 1;
};

export type MobileEntry = {
  id: string;
  entry_date: string;
  title: string;
  source: "manual" | "plan";
  ref_id: string | null;
  started_at: string;
  ended_at: string | null;
  minutes: number | null;
  crosses_midnight: 0 | 1;
  notes: string;
  created_at: string;
  updated_at: string;
  deleted: 0 | 1;
};

export const PRIORITY_LABEL = { high: "高", medium: "普通", low: "低" } as const;

export function localDate(date = new Date()): string {
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60_000).toISOString().slice(0, 10);
}

export function clockNow(date = new Date()): string {
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

export function toTimeInput(value?: string | null): string {
  if (!value) return clockNow();
  return clockNow(new Date(value));
}

export function formatClock(value?: string | null): string {
  return value ? clockNow(new Date(value)) : "--:--";
}

export function formatDuration(minutes?: number | null): string {
  const value = Number(minutes || 0);
  if (value < 60) return `${value} 分钟`;
  const hours = Math.floor(value / 60);
  const rest = value % 60;
  return rest ? `${hours} 小时 ${rest} 分钟` : `${hours} 小时`;
}

/** 把当天的 HH:mm 折成起止时刻，结束不晚于开始就算跨天。 */
export function resolveRange(date: string, start: string, end: string) {
  const startedAt = new Date(`${date}T${start}:00`);
  let endedAt = new Date(`${date}T${end}:00`);
  const crossesMidnight = endedAt <= startedAt;
  if (crossesMidnight) endedAt = new Date(endedAt.getTime() + 24 * 60 * 60 * 1000);
  const minutes = Math.max(1, Math.round((endedAt.getTime() - startedAt.getTime()) / 60_000));
  return { startedAt, endedAt, minutes, crossesMidnight };
}

export function elapsedLabel(startedAt: string, now = Date.now()): string {
  const total = Math.max(0, Math.floor((now - new Date(startedAt).getTime()) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}

export function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
