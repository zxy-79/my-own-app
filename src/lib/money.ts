/** 金额统一以「分」为单位存成整数；这里负责界面输入/展示的转换，避免小数误差。 */

/** 把界面输入的「元」转成「分」。允许 ¥、千分位逗号；失败返回 null。 */
export function parseMoneyToCents(input: string, options: { allowZero?: boolean; allowNegative?: boolean } = {}): number | null {
  const text = input.trim().replace(/[¥￥,\s]/g, "");
  const pattern = options.allowNegative ? /^-?\d+(\.\d{0,2})?$/ : /^\d+(\.\d{0,2})?$/;
  if (!pattern.test(text)) return null;
  const negative = text.startsWith("-");
  const unsigned = negative ? text.slice(1) : text;
  const [whole, fraction = ""] = unsigned.split(".");
  const cents = Number(whole) * 100 + Number((fraction + "00").slice(0, 2));
  if (!Number.isSafeInteger(cents)) return null;
  if (cents === 0 && !options.allowZero) return null;
  return negative ? -cents : cents;
}

/** 分 → 「¥1,234.56」；负数显示为「-¥1,234.56」。 */
export function formatCents(cents: number): string {
  const rounded = Math.round(Number(cents) || 0);
  const absolute = Math.abs(rounded);
  const whole = Math.floor(absolute / 100).toLocaleString("en-US");
  const fraction = String(absolute % 100).padStart(2, "0");
  return `${rounded < 0 ? "-" : ""}¥${whole}.${fraction}`;
}

/** 分 → 「+¥36.00」/「-¥36.00」，用于流水行。 */
export function formatSignedCents(cents: number): string {
  const rounded = Math.round(Number(cents) || 0);
  return `${rounded >= 0 ? "+" : "-"}${formatCents(Math.abs(rounded))}`;
}

/** 分 → 输入框里的「12.34」（不带符号和货币符号）。 */
export function centsToInput(cents: number): string {
  const rounded = Math.round(Number(cents) || 0);
  return (rounded / 100).toFixed(2);
}

export function monthOf(date: string): string {
  return date.slice(0, 7);
}

/** 月份前后移动；输入/输出都是 YYYY-MM。 */
export function shiftMonth(month: string, delta: number): string {
  const [year, rawMonth] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, rawMonth - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function formatMonth(month: string): string {
  const [year, rawMonth] = month.split("-");
  return `${year}年${Number(rawMonth)}月`;
}
