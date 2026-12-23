import { AppStore, ValidationError, type Entity } from "./store.js";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;
const ACCOUNT_TYPES = ["cash", "wallet", "debit", "credit", "other"] as const;
const TRANSACTION_KINDS = ["expense", "income", "transfer"] as const;
const DEBT_DIRECTIONS = ["payable", "receivable"] as const;
/** 单笔金额上限：约 10 亿元，足够个人记账，也挡住明显错误的超大数字。 */
const MAX_CENTS = 99_999_999_999;

type TransactionKind = (typeof TRANSACTION_KINDS)[number];

function isValidDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function isMonth(value: string): boolean {
  if (!MONTH_RE.test(value)) return false;
  const month = Number(value.slice(5));
  return month >= 1 && month <= 12;
}

function monthRange(month: string): { start: string; end: string } {
  const [year, rawMonth] = month.split("-").map(Number);
  const nextYear = rawMonth === 12 ? year + 1 : year;
  const nextMonth = rawMonth === 12 ? 1 : rawMonth + 1;
  return { start: `${month}-01`, end: `${nextYear}-${String(nextMonth).padStart(2, "0")}-01` };
}

function requireText(value: unknown, label: string, max = 80): string {
  if (typeof value !== "string") throw new ValidationError(`${label}不能为空`);
  const text = value.trim();
  if (!text) throw new ValidationError(`${label}不能为空`);
  if (text.length > max) throw new ValidationError(`${label}太长了（最多 ${max} 个字）`);
  return text;
}

function optionalText(value: unknown, label: string, max = 500): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw new ValidationError(`${label}格式不正确`);
  const text = value.trim();
  if (text.length > max) throw new ValidationError(`${label}太长了（最多 ${max} 个字）`);
  return text || null;
}

function requireDate(value: unknown, label: string): string {
  if (typeof value !== "string" || !isValidDate(value)) throw new ValidationError(`${label}格式不正确（应为 2026-12-23 这样）`);
  return value;
}

function optionalDate(value: unknown, label: string): string | null {
  if (value === undefined || value === null || value === "") return null;
  return requireDate(value, label);
}

function requireAmount(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new ValidationError(`${label}必须是大于 0 的金额`);
  }
  if (value > MAX_CENTS) throw new ValidationError(`${label}太大了，请检查一下`);
  return value;
}

function requireOneOf<T extends readonly string[]>(value: unknown, allowed: T, label: string): T[number] {
  if (typeof value !== "string" || !allowed.includes(value)) throw new ValidationError(`${label}不正确`);
  return value as T[number];
}

export class FinanceService {
  constructor(private readonly store: AppStore) {}

  // ---------- 读取 ----------

  bootstrap(): Record<string, any> {
    const accounts = this.store.list("financeAccounts").sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0));
    const categories = this.store.list("financeCategories").sort((a, b) => {
      const kindOrder = a.kind === b.kind ? 0 : a.kind === "expense" ? -1 : 1;
      return kindOrder || Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0);
    });
    const allDebts = this.store.list("financeDebts");
    const debtIds = new Set(allDebts.map((debt) => debt.id));
    const payments = this.store.list("financeDebtPayments")
      .filter((payment) => debtIds.has(String(payment.debt_id)))
      .sort((a, b) => String(b.paid_on).localeCompare(String(a.paid_on)) || String(b.created_at).localeCompare(String(a.created_at)));
    const transactions = this.store.list("financeTransactions");
    const balances = this.balances(accounts, transactions, allDebts, payments);
    const accountViews = accounts.map((account) => ({
      ...account,
      balance_cents: balances.get(String(account.id)) ?? 0,
    }));
    const paidByDebt = new Map<string, number>();
    for (const payment of payments) {
      paidByDebt.set(String(payment.debt_id), (paidByDebt.get(String(payment.debt_id)) ?? 0) + Number(payment.amount_cents ?? 0));
    }
    const debtViews: Array<Record<string, any>> = allDebts.map((debt) => {
      const paid = paidByDebt.get(String(debt.id)) ?? 0;
      return {
        ...debt,
        paid_cents: paid,
        remaining_cents: Math.max(0, Number(debt.principal_cents ?? 0) - paid),
        payments: payments.filter((payment) => payment.debt_id === debt.id),
      };
    });
    const receivableCents = debtViews.filter((debt) => debt.direction === "receivable").reduce((sum, debt) => sum + debt.remaining_cents, 0);
    const payableCents = debtViews.filter((debt) => debt.direction === "payable").reduce((sum, debt) => sum + debt.remaining_cents, 0);
    const accountsTotalCents = accountViews.reduce((sum, account) => sum + account.balance_cents, 0);
    return {
      accounts: accountViews,
      categories,
      debts: debtViews,
      overview: {
        accounts_total_cents: accountsTotalCents,
        receivable_cents: receivableCents,
        payable_cents: payableCents,
        net_worth_cents: accountsTotalCents + receivableCents - payableCents,
      },
    };
  }

  month(monthInput: unknown): Record<string, any> {
    const month = String(monthInput ?? "");
    if (!isMonth(month)) throw new ValidationError("月份格式不正确");
    const { start, end } = monthRange(month);
    const accounts = this.store.list("financeAccounts");
    const categories = this.store.list("financeCategories");
    const debts = this.store.list("financeDebts");
    const debtIds = new Set(debts.map((debt) => debt.id));
    const payments = this.store.list("financeDebtPayments").filter((payment) => debtIds.has(String(payment.debt_id)));
    const accountName = new Map(accounts.map((account) => [String(account.id), String(account.name)]));
    const categoryById = new Map(categories.map((category) => [String(category.id), category]));
    const debtById = new Map(debts.map((debt) => [String(debt.id), debt]));

    const real: Entity[] = this.store.list("financeTransactions")
      .filter((row) => String(row.occurred_on) >= start && String(row.occurred_on) < end)
      .map((row) => ({
        ...row,
        account_name: accountName.get(String(row.account_id)) ?? "",
        to_account_name: row.to_account_id ? accountName.get(String(row.to_account_id)) ?? "" : "",
        category_name: row.category_id ? String(categoryById.get(String(row.category_id))?.name ?? "") : "",
        category_icon: row.category_id ? String(categoryById.get(String(row.category_id))?.icon ?? "") : "",
        category_color: row.category_id ? String(categoryById.get(String(row.category_id))?.color ?? "") : "",
      }));

    // 借款/还款对账户余额的影响由外债表推算；这里也合成到流水里，账户余额才对得上。
    const debtFlows: Entity[] = [];
    for (const debt of debts) {
      if (!debt.account_id) continue;
      const flowSign = debt.direction === "payable" ? "in" : "out";
      if (String(debt.start_date) >= start && String(debt.start_date) < end) {
        debtFlows.push({
          id: `debt-principal:${debt.id}`,
          kind: "debt",
          flow: flowSign,
          amount_cents: Number(debt.principal_cents),
          occurred_on: debt.start_date,
          account_id: debt.account_id,
          account_name: accountName.get(String(debt.account_id)) ?? "",
          note: "",
          counterparty: debt.counterparty,
          debt_id: debt.id,
          debt_direction: debt.direction,
          is_debt_flow: true,
          created_at: debt.created_at,
        });
      }
    }
    for (const payment of payments) {
      if (!payment.account_id) continue;
      const debt = debtById.get(String(payment.debt_id));
      if (!debt) continue;
      if (String(payment.paid_on) >= start && String(payment.paid_on) < end) {
        debtFlows.push({
          id: `debt-payment:${payment.id}`,
          kind: "debt",
          flow: debt.direction === "payable" ? "out" : "in",
          amount_cents: Number(payment.amount_cents),
          occurred_on: payment.paid_on,
          account_id: payment.account_id,
          account_name: accountName.get(String(payment.account_id)) ?? "",
          note: payment.note ?? "",
          counterparty: debt.counterparty,
          debt_id: debt.id,
          debt_direction: debt.direction,
          payment_id: payment.id,
          is_debt_flow: true,
          created_at: payment.created_at,
        });
      }
    }

    const transactions: Entity[] = [...real, ...debtFlows].sort((a, b) => {
      const byDate = String(b.occurred_on).localeCompare(String(a.occurred_on));
      if (byDate !== 0) return byDate;
      return String(b.created_at).localeCompare(String(a.created_at));
    });
    const incomeCents = real.filter((row) => row.kind === "income").reduce((sum, row) => sum + Number(row.amount_cents ?? 0), 0);
    const expenseCents = real.filter((row) => row.kind === "expense").reduce((sum, row) => sum + Number(row.amount_cents ?? 0), 0);
    return {
      month,
      transactions,
      summary: { income_cents: incomeCents, expense_cents: expenseCents, balance_cents: incomeCents - expenseCents },
    };
  }

  private balances(accounts: Entity[], transactions: Entity[], debts: Entity[], payments: Entity[]): Map<string, number> {
    const result = new Map<string, number>();
    for (const account of accounts) result.set(String(account.id), Number(account.initial_balance_cents ?? 0));
    const add = (accountId: unknown, cents: number) => {
      const id = String(accountId ?? "");
      if (!id || !result.has(id)) return;
      result.set(id, (result.get(id) ?? 0) + cents);
    };
    for (const row of transactions) {
      const amount = Number(row.amount_cents ?? 0);
      if (row.kind === "income") add(row.account_id, amount);
      else if (row.kind === "expense") add(row.account_id, -amount);
      else if (row.kind === "transfer") {
        add(row.account_id, -amount);
        add(row.to_account_id, amount);
      }
    }
    const debtById = new Map(debts.map((debt) => [String(debt.id), debt]));
    for (const debt of debts) {
      if (!debt.account_id) continue;
      add(debt.account_id, debt.direction === "payable" ? Number(debt.principal_cents ?? 0) : -Number(debt.principal_cents ?? 0));
    }
    for (const payment of payments) {
      const debt = debtById.get(String(payment.debt_id));
      if (!debt || !payment.account_id) continue;
      add(payment.account_id, debt.direction === "payable" ? -Number(payment.amount_cents ?? 0) : Number(payment.amount_cents ?? 0));
    }
    return result;
  }

  // ---------- 账户 ----------

  private account(id: unknown): Entity {
    const value = String(id ?? "");
    if (!value) throw new ValidationError("请选择账户");
    try {
      return this.store.get("financeAccounts", value);
    } catch {
      throw new ValidationError("找不到这个账户，请刷新后再试");
    }
  }

  createAccount(input: Record<string, unknown>): Entity {
    const name = requireText(input.name, "账户名称", 40);
    const type = requireOneOf(input.type, ACCOUNT_TYPES, "账户类型");
    const initial = input.initial_balance_cents === undefined || input.initial_balance_cents === null
      ? 0
      : this.integer(input.initial_balance_cents, "初始余额");
    const note = optionalText(input.note, "备注", 200);
    const maxSort = Math.max(0, ...this.store.list("financeAccounts").map((row) => Number(row.sort_order ?? 0)));
    return this.store.create("financeAccounts", { name, type, initial_balance_cents: initial, note, sort_order: maxSort + 10 });
  }

  updateAccount(id: string, input: Record<string, unknown>): Entity {
    const existing = this.account(id);
    const name = input.name === undefined ? String(existing.name) : requireText(input.name, "账户名称", 40);
    const type = input.type === undefined ? String(existing.type) : requireOneOf(input.type, ACCOUNT_TYPES, "账户类型");
    const initial = input.initial_balance_cents === undefined
      ? Number(existing.initial_balance_cents ?? 0)
      : this.integer(input.initial_balance_cents, "初始余额");
    const note = input.note === undefined ? existing.note : optionalText(input.note, "备注", 200);
    return this.store.update("financeAccounts", id, { name, type, initial_balance_cents: initial, note });
  }

  deleteAccount(id: string): Entity {
    this.account(id);
    // 已经躺在回收站里的流水也算「在用」：否则先删流水、删账户、再从回收站恢复流水，
    // 恢复出来的那笔账就找不到账户了。要彻底删账户，先把回收站里的相关记录清掉。
    const usedByTransactions = this.store.list("financeTransactions", true).some((row) => row.account_id === id || row.to_account_id === id);
    const allDebts = this.store.list("financeDebts", true);
    const usedByDebts = allDebts.some((row) => row.account_id === id);
    const debtIds = new Set(allDebts.map((row) => row.id));
    const usedByPayments = this.store.list("financeDebtPayments", true).some((row) => row.account_id === id && debtIds.has(String(row.debt_id)));
    if (usedByTransactions || usedByDebts || usedByPayments) {
      throw new ValidationError("这个账户还有流水或外债记录在用（包括回收站里的），不能删除");
    }
    return this.store.softDelete("financeAccounts", id);
  }

  // ---------- 流水 ----------

  private category(id: unknown, kind: TransactionKind): Entity {
    const value = String(id ?? "");
    if (!value) throw new ValidationError("请选择分类");
    let row: Entity;
    try {
      row = this.store.get("financeCategories", value);
    } catch {
      throw new ValidationError("找不到这个分类，请刷新后再试");
    }
    if (row.kind !== kind) throw new ValidationError("分类和这笔账的类型对不上");
    if (row.is_hidden) throw new ValidationError("这个分类已经隐藏了，换一个吧");
    return row;
  }

  private normalizeTransaction(input: Record<string, unknown>, existing?: Entity): Record<string, any> {
    const kind = requireOneOf(input.kind ?? existing?.kind, TRANSACTION_KINDS, "账目类型");
    const amount = requireAmount(input.amount_cents ?? existing?.amount_cents, "金额");
    const occurredOn = requireDate(input.occurred_on ?? existing?.occurred_on, "日期");
    const account = this.account(input.account_id ?? existing?.account_id);
    const note = input.note === undefined ? existing?.note ?? "" : optionalText(input.note, "备注", 200) ?? "";
    if (kind === "transfer") {
      const toAccount = this.account(input.to_account_id ?? (existing?.kind === "transfer" ? existing?.to_account_id : undefined));
      if (toAccount.id === account.id) throw new ValidationError("转出和转入不能是同一个账户");
      return { kind, amount_cents: amount, occurred_on: occurredOn, account_id: account.id, to_account_id: toAccount.id, category_id: null, note };
    }
    const category = this.category(input.category_id ?? (existing?.kind === kind ? existing?.category_id : undefined), kind);
    return { kind, amount_cents: amount, occurred_on: occurredOn, account_id: account.id, to_account_id: null, category_id: category.id, note };
  }

  createTransaction(input: Record<string, unknown>): Entity {
    return this.store.create("financeTransactions", this.normalizeTransaction(input));
  }

  updateTransaction(id: string, input: Record<string, unknown>): Entity {
    const existing = this.store.get("financeTransactions", id);
    return this.store.update("financeTransactions", id, this.normalizeTransaction(input, existing));
  }

  deleteTransaction(id: string): Entity {
    this.store.get("financeTransactions", id);
    return this.store.softDelete("financeTransactions", id);
  }

  // ---------- 外债 ----------

  private debtView(debt: Entity): Record<string, any> {
    const payments = this.store.list("financeDebtPayments")
      .filter((payment) => payment.debt_id === debt.id)
      .sort((a, b) => String(b.paid_on).localeCompare(String(a.paid_on)) || String(b.created_at).localeCompare(String(a.created_at)));
    const paid = payments.reduce((sum, payment) => sum + Number(payment.amount_cents ?? 0), 0);
    return { ...debt, paid_cents: paid, remaining_cents: Math.max(0, Number(debt.principal_cents ?? 0) - paid), payments };
  }

  private optionalAccount(value: unknown): string | null {
    if (value === undefined || value === null || value === "") return null;
    return this.account(value).id;
  }

  private optionalPositiveAmount(value: unknown, label: string): number {
    if (value === undefined || value === null || value === "" || value === 0) return 0;
    return requireAmount(value, label);
  }

  createDebt(input: Record<string, unknown>): Record<string, any> {
    const direction = requireOneOf(input.direction, DEBT_DIRECTIONS, "借款方向");
    const counterparty = requireText(input.counterparty, "对方", 60);
    const principal = requireAmount(input.principal_cents, "借款金额");
    const startDate = requireDate(input.start_date, "借款日期");
    const dueDate = optionalDate(input.due_date, "到期日");
    const accountId = this.optionalAccount(input.account_id);
    const note = optionalText(input.note, "备注", 500);
    const initialPaid = this.optionalPositiveAmount(input.initial_paid_cents, "之前已还金额");
    if (initialPaid > principal) throw new ValidationError("之前已还金额不能超过借款金额");
    const debt = this.store.create("financeDebts", {
      direction, counterparty, principal_cents: principal, start_date: startDate, due_date: dueDate, account_id: accountId, note,
    });
    if (initialPaid > 0) {
      this.store.create("financeDebtPayments", {
        debt_id: debt.id,
        amount_cents: initialPaid,
        paid_on: startDate,
        account_id: null,
        note: "之前已还/已收（不计入当前账户）",
      });
    }
    return this.debtView(debt);
  }

  updateDebt(id: string, input: Record<string, unknown>): Record<string, any> {
    const existing = this.store.get("financeDebts", id);
    const direction = input.direction === undefined ? existing.direction : requireOneOf(input.direction, DEBT_DIRECTIONS, "借款方向");
    const counterparty = input.counterparty === undefined ? existing.counterparty : requireText(input.counterparty, "对方", 60);
    const principal = input.principal_cents === undefined ? Number(existing.principal_cents) : requireAmount(input.principal_cents, "借款金额");
    const startDate = input.start_date === undefined ? existing.start_date : requireDate(input.start_date, "借款日期");
    const dueDate = input.due_date === undefined ? existing.due_date : optionalDate(input.due_date, "到期日");
    const accountId = input.account_id === undefined ? existing.account_id : this.optionalAccount(input.account_id);
    const note = input.note === undefined ? existing.note : optionalText(input.note, "备注", 500);
    const paid = this.store.list("financeDebtPayments").filter((payment) => payment.debt_id === id).reduce((sum, payment) => sum + Number(payment.amount_cents ?? 0), 0);
    if (principal < paid) throw new ValidationError("借款金额不能小于已经还掉的金额");
    const updated = this.store.update("financeDebts", id, {
      direction, counterparty, principal_cents: principal, start_date: startDate, due_date: dueDate, account_id: accountId, note,
    });
    return this.debtView(updated);
  }

  deleteDebt(id: string): Entity {
    this.store.get("financeDebts", id);
    return this.store.softDelete("financeDebts", id);
  }

  addPayment(debtId: string, input: Record<string, unknown>): Entity {
    const debt = this.store.get("financeDebts", debtId);
    const amount = requireAmount(input.amount_cents, "还款金额");
    const paidOn = requireDate(input.paid_on, "还款日期");
    const accountId = this.optionalAccount(input.account_id);
    const note = optionalText(input.note, "备注", 200);
    const paid = this.store.list("financeDebtPayments").filter((payment) => payment.debt_id === debtId).reduce((sum, payment) => sum + Number(payment.amount_cents ?? 0), 0);
    if (paid + amount > Number(debt.principal_cents)) throw new ValidationError("这次金额超过了还剩的欠款");
    return this.store.create("financeDebtPayments", {
      debt_id: debtId, amount_cents: amount, paid_on: paidOn, account_id: accountId, note,
    });
  }

  deletePayment(id: string): Entity {
    this.store.get("financeDebtPayments", id);
    return this.store.softDelete("financeDebtPayments", id);
  }

  private integer(value: unknown, label: string): number {
    if (typeof value !== "number" || !Number.isInteger(value)) throw new ValidationError(`${label}格式不正确`);
    if (Math.abs(value) > MAX_CENTS) throw new ValidationError(`${label}太大了，请检查一下`);
    return value;
  }
}
