import { describe, expect, it } from "vitest";
import { centsToInput, formatCents, formatMonth, formatSignedCents, parseMoneyToCents, shiftMonth } from "../../src/lib/money";

describe("money helpers", () => {
  it("converts yuan input to integer cents without floating point drift", () => {
    expect(parseMoneyToCents("0.1")).toBe(10);
    expect(parseMoneyToCents("0.2")).toBe(20);
    expect(parseMoneyToCents("12.34")).toBe(1234);
    expect(parseMoneyToCents("¥1,234.5")).toBe(123450);
    expect(parseMoneyToCents("0.29")).toBe(29);
    expect(parseMoneyToCents("19.99")).toBe(1999);
  });

  it("rejects empty, zero, too many decimals and malformed input", () => {
    expect(parseMoneyToCents("")).toBeNull();
    expect(parseMoneyToCents("0")).toBeNull();
    expect(parseMoneyToCents("0.00")).toBeNull();
    expect(parseMoneyToCents("12.345")).toBeNull();
    expect(parseMoneyToCents("abc")).toBeNull();
    expect(parseMoneyToCents("-5")).toBeNull();
    expect(parseMoneyToCents("0", { allowZero: true })).toBe(0);
    expect(parseMoneyToCents("-12.30", { allowNegative: true })).toBe(-1230);
  });

  it("formats cents for display and inputs", () => {
    expect(formatCents(0)).toBe("¥0.00");
    expect(formatCents(3000)).toBe("¥30.00");
    expect(formatCents(123456)).toBe("¥1,234.56");
    expect(formatCents(-3000)).toBe("-¥30.00");
    expect(formatSignedCents(800000)).toBe("+¥8,000.00");
    expect(formatSignedCents(-3000)).toBe("-¥30.00");
    expect(centsToInput(123456)).toBe("1234.56");
    expect(centsToInput(30)).toBe("0.30");
  });

  it("moves months across year boundaries", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(formatMonth("2026-12")).toBe("2026年12月");
  });
});
