import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Airplane, ArrowsLeftRight, Bank, Basket, BookOpen, Briefcase, Bus, CaretLeft, CaretRight,
  ChartLineUp, Clock, Coins, CreditCard, DotsThree, Envelope, FirstAidKit, ForkKnife, GameController,
  Gift, HandCoins, House, Lightning, MagnifyingGlass, Medal, Money, Phone, Plus, Receipt,
  ShoppingBag, Trash, Wallet, WarningCircle, X, PencilSimple,
} from "@phosphor-icons/react";
import type { Icon } from "@phosphor-icons/react";
import { api, type FinanceAccount, type FinanceDebt } from "../api";
import { useWorkspace } from "../WorkspaceContext";
import { Badge, Button, ConfirmDialog, EmptyState, ErrorState, IconButton, Modal, PageHeader, Section, Skeleton } from "../components/ui";
import { ModuleArtwork } from "../components/ModuleArtwork";
import type { Entity } from "../types";
import { addDays, classNames, formatDate, localDate } from "../utils";
import { centsToInput, formatCents, formatMonth, formatSignedCents, parseMoneyToCents, shiftMonth } from "../lib/money";

type Tab = "transactions" | "debts" | "accounts";
type EntryKind = "expense" | "income" | "transfer";
type DebtDirection = "payable" | "receivable";
type ConfirmState = {
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  run: () => Promise<void>;
};

const LAST_ACCOUNT_KEY = "muzi.finance.lastAccount";
const lastCategoryKey = (kind: string) => `muzi.finance.lastCategory.${kind}`;

function readStorage(key: string): string {
  try {
    return window.localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* 浏览器不让存也不影响记账 */
  }
}

const CATEGORY_ICONS: Record<string, Icon> = {
  "fork-knife": ForkKnife,
  bus: Bus,
  basket: Basket,
  "shopping-bag": ShoppingBag,
  house: House,
  lightning: Lightning,
  phone: Phone,
  "game-controller": GameController,
  clock: Clock,
  "book-open": BookOpen,
  "first-aid": FirstAidKit,
  gift: Gift,
  airplane: Airplane,
  "dots-three": DotsThree,
  briefcase: Briefcase,
  medal: Medal,
  "chart-line-up": ChartLineUp,
  receipt: Receipt,
  envelope: Envelope,
};

const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  cash: "现金",
  wallet: "钱包",
  debit: "储蓄卡",
  credit: "信用卡",
  other: "其他",
};

const ACCOUNT_TONES: Record<string, string> = {
  cash: "sage",
  wallet: "teal",
  debit: "sky",
  credit: "rose",
  other: "graphite",
};

const ACCOUNT_ICONS: Record<string, Icon> = {
  cash: Coins,
  wallet: Wallet,
  debit: Bank,
  credit: CreditCard,
  other: Money,
};

const KIND_LABELS: Record<EntryKind, string> = { expense: "支出", income: "收入", transfer: "转账" };

function readLastCategory(categories: Entity[], kind: Exclude<EntryKind, "transfer">): string {
  const id = readStorage(lastCategoryKey(kind));
  return id && categories.some((category) => category.id === id && category.kind === kind && !Number(category.is_hidden)) ? id : "";
}

function CategoryIcon({ icon, tone = "graphite", size = 18 }: { icon?: string; tone?: string; size?: number }) {
  const IconComponent = CATEGORY_ICONS[icon ?? ""] ?? DotsThree;
  return (
    <span className="finance-cat-icon" data-tone={tone}>
      <IconComponent size={size} weight="duotone" />
    </span>
  );
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "操作失败，请重试";
}

/** 借款日期、到期日这类可能跨年的日期，把年份也写出来，避免看混。 */
function formatFullDate(value?: string | null): string {
  if (!value) return "";
  const [year, month, day] = String(value).split("-").map(Number);
  if (!year || !month || !day) return String(value);
  return `${year}年${month}月${day}日`;
}

export function FinancePage() {
  const { run } = useWorkspace();
  const queryClient = useQueryClient();
  const today = localDate();
  const currentMonth = today.slice(0, 7);
  const [tab, setTab] = useState<Tab>("transactions");
  const [month, setMonth] = useState(currentMonth);
  const [filters, setFilters] = useState({ type: "all", account: "all", category: "all", keyword: "" });
  const [debtDirection, setDebtDirection] = useState<DebtDirection>("payable");
  const [expandedDebtId, setExpandedDebtId] = useState<string | null>(null);
  const [entry, setEntry] = useState<{ transaction?: Entity; kind: EntryKind } | null>(null);
  const [accountForm, setAccountForm] = useState<{ account?: FinanceAccount } | null>(null);
  const [debtForm, setDebtForm] = useState<{ debt?: FinanceDebt } | null>(null);
  const [paymentFor, setPaymentFor] = useState<FinanceDebt | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [notice, setNotice] = useState("");
  const [flashId, setFlashId] = useState("");

  const bootstrap = useQuery({
    queryKey: ["finance-bootstrap"],
    queryFn: api.financeBootstrap,
    staleTime: 0,
    refetchOnMount: "always",
  });
  const monthQuery = useQuery({
    queryKey: ["finance-month", month],
    queryFn: () => api.financeMonth(month),
    staleTime: 0,
    refetchOnMount: "always",
  });

  useEffect(() => {
    if (!flashId) return;
    const timer = window.setTimeout(() => setFlashId(""), 1800);
    return () => window.clearTimeout(timer);
  }, [flashId]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const accounts = useMemo(() => bootstrap.data?.accounts ?? [], [bootstrap.data]);
  const categories = useMemo(() => bootstrap.data?.categories ?? [], [bootstrap.data]);
  const debts = useMemo(() => bootstrap.data?.debts ?? [], [bootstrap.data]);
  const overview = bootstrap.data?.overview;
  const summary = monthQuery.data?.summary;
  const monthPrefix = month === currentMonth ? "本月" : formatMonth(month);
  const accountsById = useMemo(() => new Map(accounts.map((account) => [String(account.id), account])), [accounts]);

  const recentCategoryIds = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of monthQuery.data?.transactions ?? []) {
      if (row.is_debt_flow || !row.category_id) continue;
      counts.set(String(row.category_id), (counts.get(String(row.category_id)) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  }, [monthQuery.data]);

  const defaultAccountId = useMemo(() => {
    const saved = readStorage(LAST_ACCOUNT_KEY);
    if (saved && accounts.some((account) => account.id === saved)) return saved;
    const recent = monthQuery.data?.transactions.find((row) => !row.is_debt_flow && row.account_id)?.account_id;
    if (recent && accounts.some((account) => account.id === recent)) return String(recent);
    return String(accounts[0]?.id ?? "");
  }, [accounts, monthQuery.data]);

  const filteredTransactions = useMemo(() => {
    const keyword = filters.keyword.trim().toLowerCase();
    return (monthQuery.data?.transactions ?? []).filter((row) => {
      if (filters.type !== "all" && row.kind !== filters.type) return false;
      if (filters.account !== "all" && row.account_id !== filters.account && row.to_account_id !== filters.account) return false;
      if (filters.category !== "all" && row.category_id !== filters.category) return false;
      if (keyword) {
        const haystack = [row.note, row.category_name, row.counterparty, row.account_name, row.to_account_name]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(keyword)) return false;
      }
      return true;
    });
  }, [monthQuery.data, filters]);

  const groups = useMemo(() => {
    const map = new Map<string, Entity[]>();
    for (const row of filteredTransactions) {
      const date = String(row.occurred_on);
      const list = map.get(date);
      if (list) list.push(row);
      else map.set(date, [row]);
    }
    return [...map.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([date, items]) => ({ date, items }));
  }, [filteredTransactions]);

  const hasActiveFilters = filters.type !== "all" || filters.account !== "all" || filters.category !== "all" || filters.keyword.trim() !== "";
  const resetFilters = () => setFilters({ type: "all", account: "all", category: "all", keyword: "" });
  const payableDebts = debts.filter((debt) => debt.direction === "payable");
  const receivableDebts = debts.filter((debt) => debt.direction === "receivable");
  const visibleDebts = (debtDirection === "payable" ? payableDebts : receivableDebts).slice().sort((a, b) => {
    const aOpen = Number(a.remaining_cents) > 0 ? 0 : 1;
    const bOpen = Number(b.remaining_cents) > 0 ? 0 : 1;
    if (aOpen !== bOpen) return aOpen - bOpen;
    if (a.due_date && b.due_date) return String(a.due_date).localeCompare(String(b.due_date));
    if (a.due_date) return -1;
    if (b.due_date) return 1;
    return String(b.start_date).localeCompare(String(a.start_date));
  });
  const expenseCategories = categories.filter((category) => category.kind === "expense" && !Number(category.is_hidden));
  const incomeCategories = categories.filter((category) => category.kind === "income" && !Number(category.is_hidden));

  const refreshFinance = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["finance-bootstrap"] }),
      queryClient.invalidateQueries({ queryKey: ["finance-month"] }),
    ]);
  };
  const act = async <T,>(operation: () => Promise<T>): Promise<T> => {
    const result = await run(operation);
    await refreshFinance();
    return result;
  };
  const fail = (error: unknown) => setNotice(messageOf(error));

  const openNewEntry = () => {
    setNotice("");
    setEntry({ kind: "expense" });
  };
  const openEditEntry = (transaction: Entity) => {
    setNotice("");
    setEntry({ transaction, kind: String(transaction.kind) as EntryKind });
  };

  const submitEntry = async (values: Record<string, any>) => {
    const saved = entry?.transaction
      ? await act(() => api.updateFinanceTransaction(entry.transaction!.id, values))
      : await act(() => api.createFinanceTransaction(values));
    writeStorage(LAST_ACCOUNT_KEY, String(values.account_id ?? ""));
    if (values.kind === "expense" || values.kind === "income") {
      writeStorage(lastCategoryKey(values.kind), String(values.category_id ?? ""));
    }
    const savedMonth = String(saved.occurred_on).slice(0, 7);
    if (savedMonth !== month) setMonth(savedMonth);
    setFlashId(String(saved.id));
    setEntry(null);
  };

  const askDeleteTransaction = (transaction: Entity) => {
    setEntry(null);
    setConfirm({
      title: "删除这笔账？",
      description: "会移到「数据与设置」的回收站里，之后还能恢复。",
      confirmLabel: "移到回收站",
      danger: true,
      run: async () => {
        try {
          await act(() => api.deleteFinanceTransaction(transaction.id));
        } catch (error) {
          fail(error);
        }
      },
    });
  };

  const submitAccount = async (values: Record<string, any>) => {
    if (accountForm?.account) await act(() => api.updateFinanceAccount(accountForm.account!.id, values));
    else await act(() => api.createFinanceAccount(values));
    setAccountForm(null);
  };

  const askDeleteAccount = (account: FinanceAccount) => {
    setConfirm({
      title: `删除账户「${account.name}」？`,
      description: "这个账户会被移到回收站；如果它还有流水或外债，会删不掉并给你提示。",
      confirmLabel: "移到回收站",
      danger: true,
      run: async () => {
        try {
          await act(() => api.deleteFinanceAccount(account.id));
        } catch (error) {
          fail(error);
        }
      },
    });
  };

  const submitDebt = async (values: Record<string, any>) => {
    if (debtForm?.debt) await act(() => api.updateFinanceDebt(debtForm.debt!.id, values));
    else await act(() => api.createFinanceDebt(values));
    setDebtForm(null);
  };

  const askDeleteDebt = (debt: FinanceDebt) => {
    setConfirm({
      title: `删除「${debt.counterparty}」的外债记录？`,
      description: "会移到回收站；已经记录的还款/收款会保留，外债恢复后它们也会一起回来。",
      confirmLabel: "移到回收站",
      danger: true,
      run: async () => {
        try {
          await act(() => api.deleteFinanceDebt(debt.id));
          setExpandedDebtId(null);
        } catch (error) {
          fail(error);
        }
      },
    });
  };

  const askDeletePayment = (debt: FinanceDebt, payment: Entity) => {
    const label = debt.direction === "payable" ? "还款" : "收款";
    setConfirm({
      title: `删除这条${label}记录？`,
      description: `${formatCents(Number(payment.amount_cents))} · ${payment.paid_on}。删除后会重新计算剩余金额${payment.account_id ? "，并调整对应账户余额" : ""}。`,
      confirmLabel: "删除记录",
      danger: true,
      run: async () => {
        try {
          await act(() => api.deleteFinancePayment(payment.id));
        } catch (error) {
          fail(error);
        }
      },
    });
  };

  const submitPayment = async (values: Record<string, any>) => {
    if (!paymentFor) return;
    await act(() => api.createFinancePayment(paymentFor.id, values));
    setPaymentFor(null);
  };

  const openDebtFromFlow = (row: Entity) => {
    setTab("debts");
    setDebtDirection(row.debt_direction === "receivable" ? "receivable" : "payable");
    setExpandedDebtId(String(row.debt_id));
  };

  const header = (
    <PageHeader
      icon={<ModuleArtwork module="finance" />}
      eyebrow="收支 · 账户 · 外债"
      title="财务"
      description="每天的收入、支出和外债，记下就自动算清楚；别人欠我的、我欠别人的都分开记。"
      actions={<Button disabled={!bootstrap.data} onClick={openNewEntry}><Plus size={17} />记一笔</Button>}
    />
  );

  if (bootstrap.isLoading) return <div>{header}<Skeleton lines={8} /></div>;
  if (bootstrap.error || !bootstrap.data || !overview) {
    return (
      <div>
        {header}
        <ErrorState message={bootstrap.error ? messageOf(bootstrap.error) : "财务数据暂时读不出来"} onRetry={() => void bootstrap.refetch()} />
      </div>
    );
  }

  const yesterday = addDays(today, -1);
  const accountName = (id: unknown) => accountsById.get(String(id ?? ""))?.name ?? "未知账户";

  return (
    <div className="finance-page">
      {header}
      {notice ? (
        <div className="finance-notice" role="alert">
          <WarningCircle size={16} weight="fill" />
          <span>{notice}</span>
          <button type="button" aria-label="关闭提示" onClick={() => setNotice("")}><X size={14} /></button>
        </div>
      ) : null}

      <div className="finance-overview">
        <div className="finance-stat" data-tone="coral"><span>{monthPrefix}支出</span><strong>{summary ? formatCents(summary.expense_cents) : "—"}</strong></div>
        <div className="finance-stat" data-tone="teal"><span>{monthPrefix}收入</span><strong>{summary ? formatCents(summary.income_cents) : "—"}</strong></div>
        <div className="finance-stat" data-tone="sky"><span>{monthPrefix}结余</span><strong className={classNames(summary && summary.balance_cents < 0 && "is-negative")}>{summary ? formatCents(summary.balance_cents) : "—"}</strong></div>
        <div className="finance-stat finance-stat-worth" data-tone="amber">
          <span>净资产</span>
          <strong className={classNames(overview.net_worth_cents < 0 && "is-negative")}>{formatCents(overview.net_worth_cents)}</strong>
          <small>账户余额 + 别人欠我 − 我欠别人</small>
        </div>
      </div>

      <div className="finance-tabs-row">
        <div className="segmented finance-tabs" role="tablist" aria-label="财务分区">
          {([["transactions", "流水"], ["debts", "外债"], ["accounts", "账户"]] as Array<[Tab, string]>).map(([value, label]) => (
            <button key={value} type="button" role="tab" aria-selected={tab === value} className={tab === value ? "active" : ""} onClick={() => setTab(value)}>
              {label}
            </button>
          ))}
        </div>
        <span className="finance-batch-hint">预算、统计和分类管理在第二批上线</span>
      </div>

      {tab === "transactions" ? (
        <Section
          title="流水"
          description="按天汇总；支出、收入、转账分开显示，点一笔可以修改或删除。"
          action={
            <div className="finance-month-nav">
              <IconButton label="上一个月" onClick={() => setMonth(shiftMonth(month, -1))}><CaretLeft size={17} /></IconButton>
              <strong>{formatMonth(month)}</strong>
              <IconButton label="下一个月" onClick={() => setMonth(shiftMonth(month, 1))}><CaretRight size={17} /></IconButton>
              {month !== currentMonth ? <Button variant="ghost" size="sm" onClick={() => setMonth(currentMonth)}>回到本月</Button> : null}
            </div>
          }
        >
          <div className="finance-filters">
            <label className="finance-search">
              <MagnifyingGlass size={15} />
              <input aria-label="搜索流水" placeholder="搜索备注、分类、对方" value={filters.keyword} onChange={(event) => setFilters({ ...filters, keyword: event.target.value })} />
            </label>
            <select aria-label="按类型筛选" value={filters.type} onChange={(event) => setFilters({ ...filters, type: event.target.value, category: "all" })}>
              <option value="all">全部类型</option>
              <option value="expense">支出</option>
              <option value="income">收入</option>
              <option value="transfer">转账</option>
              <option value="debt">外债</option>
            </select>
            <select aria-label="按账户筛选" value={filters.account} onChange={(event) => setFilters({ ...filters, account: event.target.value })}>
              <option value="all">全部账户</option>
              {accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
            </select>
            <select aria-label="按分类筛选" value={filters.category} disabled={filters.type === "transfer" || filters.type === "debt"} onChange={(event) => setFilters({ ...filters, category: event.target.value })}>
              <option value="all">全部分类</option>
              {expenseCategories.length ? <optgroup label="支出">{expenseCategories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</optgroup> : null}
              {incomeCategories.length ? <optgroup label="收入">{incomeCategories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</optgroup> : null}
            </select>
            {hasActiveFilters ? <button type="button" className="finance-clear-filters" onClick={resetFilters}>清空筛选</button> : null}
          </div>

          {monthQuery.isLoading ? <Skeleton lines={6} /> : monthQuery.error ? (
            <ErrorState message={messageOf(monthQuery.error)} onRetry={() => void monthQuery.refetch()} />
          ) : groups.length === 0 ? (
            <EmptyState
              title={hasActiveFilters ? "没有符合条件的记录" : "这个月还没有记账"}
              description={hasActiveFilters ? "换个筛选条件，或者清空筛选看看全部。" : "点「记一笔」，从今天的第一笔收入和支出开始。"}
              action={hasActiveFilters
                ? <Button variant="secondary" size="sm" onClick={resetFilters}>清空筛选</Button>
                : <Button size="sm" onClick={openNewEntry}><Plus size={16} />记一笔</Button>}
            />
          ) : (
            <div className="finance-day-list">
              {groups.map((group) => {
                const dayExpense = group.items.filter((row) => row.kind === "expense").reduce((sum, row) => sum + Number(row.amount_cents ?? 0), 0);
                const dayIncome = group.items.filter((row) => row.kind === "income").reduce((sum, row) => sum + Number(row.amount_cents ?? 0), 0);
                const label = group.date === today ? "今天" : group.date === yesterday ? "昨天" : formatDate(group.date);
                return (
                  <div className="finance-day" key={group.date}>
                    <div className="finance-day-head">
                      <strong>{label}</strong>
                      <span>
                        {dayExpense ? `支 ${formatCents(dayExpense)}` : ""}
                        {dayExpense && dayIncome ? " · " : ""}
                        {dayIncome ? `收 ${formatCents(dayIncome)}` : ""}
                      </span>
                    </div>
                    <div className="finance-day-rows">
                      {group.items.map((row) => (
                        <TransactionRow
                          key={row.id}
                          row={row}
                          flash={row.id === flashId}
                          onEdit={() => openEditEntry(row)}
                          onOpenDebt={() => openDebtFromFlow(row)}
                        />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Section>
      ) : null}

      {tab === "debts" ? (
        <Section
          title="外债"
          description="借入、还款不混进日常收支；选了账户才会自动改账户余额。"
          action={<Button onClick={() => setDebtForm({})}><Plus size={16} />新增外债</Button>}
        >
          <div className="finance-debt-tabs">
            <button type="button" className={classNames("finance-debt-stat", debtDirection === "payable" && "is-active")} aria-pressed={debtDirection === "payable"} onClick={() => { setDebtDirection("payable"); setExpandedDebtId(null); }}>
              <span>我欠别人 · 待还</span>
              <strong>{formatCents(overview.payable_cents)}</strong>
              <small>{payableDebts.length} 笔</small>
            </button>
            <button type="button" className={classNames("finance-debt-stat", debtDirection === "receivable" && "is-active")} aria-pressed={debtDirection === "receivable"} onClick={() => { setDebtDirection("receivable"); setExpandedDebtId(null); }}>
              <span>别人欠我 · 待收</span>
              <strong>{formatCents(overview.receivable_cents)}</strong>
              <small>{receivableDebts.length} 笔</small>
            </button>
          </div>

          {visibleDebts.length === 0 ? (
            <EmptyState
              title={debtDirection === "payable" ? "还没有「我欠别人」的记录" : "还没有「别人欠我」的记录"}
              description={debtDirection === "payable" ? "借了别人的钱、或者要向别人还的钱，都可以记在这里。" : "借出去的钱、别人该还你的钱，都可以记在这里。"}
              action={<Button size="sm" onClick={() => setDebtForm({})}><Plus size={16} />新增外债</Button>}
            />
          ) : (
            <div className="finance-debt-list">
              {visibleDebts.map((debt) => {
                const principal = Number(debt.principal_cents ?? 0);
                const paid = Number(debt.paid_cents ?? 0);
                const remaining = Number(debt.remaining_cents ?? 0);
                const ratio = principal > 0 ? Math.min(100, Math.round((paid / principal) * 100)) : 0;
                const paidLabel = debt.direction === "payable" ? "已还" : "已收";
                const overdue = Boolean(debt.due_date) && remaining > 0 && String(debt.due_date) < today;
                const historyOpen = expandedDebtId === debt.id;
                return (
                  <article className="finance-debt-card" key={debt.id}>
                    <div className="finance-debt-card-head">
                      <div className="finance-debt-person">
                        <strong>{debt.counterparty}</strong>
                        {remaining === 0 ? <Badge tone="success">已结清</Badge> : overdue ? <Badge tone="warning">已到期</Badge> : null}
                      </div>
                      <div className="finance-debt-remaining"><small>剩余</small><strong>{formatCents(remaining)}</strong></div>
                    </div>
                    <div className="finance-debt-progress" aria-hidden="true"><span style={{ width: `${ratio}%` }} /></div>
                    <div className="finance-debt-meta">
                      <span>{debt.direction === "payable" ? "借了" : "借出"} {formatCents(principal)}</span>
                      <span>{paidLabel} {formatCents(paid)}</span>
                      {debt.due_date ? <span>到期 {formatFullDate(debt.due_date)}</span> : null}
                      {debt.start_date ? <span>借款 {formatFullDate(debt.start_date)}</span> : null}
                    </div>
                    {debt.note ? <p className="finance-debt-note">{debt.note}</p> : null}
                    <div className="finance-debt-actions">
                      <Button size="sm" disabled={remaining === 0} onClick={() => setPaymentFor(debt)}><HandCoins size={15} />{debt.direction === "payable" ? "还一笔" : "收一笔"}</Button>
                      <Button variant="ghost" size="sm" onClick={() => setDebtForm({ debt })}><PencilSimple size={15} />编辑</Button>
                      <Button variant="ghost" size="sm" className="danger-text" onClick={() => askDeleteDebt(debt)}><Trash size={15} />删除</Button>
                      {debt.payments.length ? (
                        <button type="button" className="finance-debt-history-toggle" aria-expanded={historyOpen} onClick={() => setExpandedDebtId(historyOpen ? null : debt.id)}>
                          {debt.direction === "payable" ? "还款记录" : "收款记录"}（{debt.payments.length}）
                        </button>
                      ) : null}
                    </div>
                    {historyOpen && debt.payments.length ? (
                      <div className="finance-debt-payments">
                        {debt.payments.map((payment) => (
                          <div className="finance-debt-payment" key={payment.id}>
                            <div>
                              <strong>{formatCents(Number(payment.amount_cents ?? 0))}</strong>
                              <small>{formatDate(payment.paid_on)} · {payment.account_id ? accountName(payment.account_id) : "未关联账户"}{payment.note ? ` · ${payment.note}` : ""}</small>
                            </div>
                            <IconButton label={`删除这条${debt.direction === "payable" ? "还款" : "收款"}记录`} onClick={() => askDeletePayment(debt, payment)}><Trash size={15} /></IconButton>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </article>
                );
              })}
            </div>
          )}
        </Section>
      ) : null}

      {tab === "accounts" ? (
        <Section
          title="账户"
          description={`${accounts.length} 个账户，余额合计 ${formatCents(overview.accounts_total_cents)}。信用卡显示为欠款；转账不算支出。`}
          action={<Button onClick={() => setAccountForm({})}><Plus size={16} />新增账户</Button>}
        >
          {accounts.length === 0 ? (
            <EmptyState title="还没有账户" description="先加一个常用的账户，比如微信、银行卡或现金。" action={<Button size="sm" onClick={() => setAccountForm({})}><Plus size={16} />新增账户</Button>} />
          ) : (
            <div className="finance-account-grid">
              {accounts.map((account) => {
                const balance = Number(account.balance_cents ?? 0);
                const isDebtAccount = account.type === "credit" && balance < 0;
                const IconComponent = ACCOUNT_ICONS[String(account.type)] ?? Money;
                return (
                  <article className="finance-account-card" key={account.id}>
                    <span className="finance-cat-icon" data-tone={ACCOUNT_TONES[String(account.type)] ?? "graphite"}><IconComponent size={19} weight="duotone" /></span>
                    <div className="finance-account-copy">
                      <strong>{account.name}</strong>
                      <small>{ACCOUNT_TYPE_LABELS[String(account.type)] ?? "账户"}{account.note ? ` · ${account.note}` : ""}</small>
                    </div>
                    <div className="finance-account-balance">
                      <small>{isDebtAccount ? "当前欠款" : "当前余额"}</small>
                      <strong className={classNames(isDebtAccount && "is-negative")}>{isDebtAccount ? formatCents(Math.abs(balance)) : formatCents(balance)}</strong>
                    </div>
                    <div className="finance-account-actions">
                      <IconButton label={`编辑账户 ${account.name}`} onClick={() => setAccountForm({ account })}><PencilSimple size={16} /></IconButton>
                      <IconButton label={`删除账户 ${account.name}`} onClick={() => askDeleteAccount(account)}><Trash size={16} /></IconButton>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </Section>
      ) : null}

      {entry ? (
        <EntryModal
          transaction={entry.transaction}
          initialKind={entry.kind}
          accounts={accounts}
          categories={categories}
          recentCategoryIds={recentCategoryIds}
          defaultAccountId={defaultAccountId}
          defaultDate={today}
          onClose={() => setEntry(null)}
          onSubmit={submitEntry}
          onDelete={entry.transaction ? () => askDeleteTransaction(entry.transaction!) : undefined}
        />
      ) : null}

      {accountForm ? (
        <AccountModal account={accountForm.account} onClose={() => setAccountForm(null)} onSubmit={submitAccount} />
      ) : null}

      {debtForm ? (
        <DebtModal debt={debtForm.debt} accounts={accounts} onClose={() => setDebtForm(null)} onSubmit={submitDebt} />
      ) : null}

      {paymentFor ? (
        <PaymentModal debt={paymentFor} accounts={accounts} onClose={() => setPaymentFor(null)} onSubmit={submitPayment} />
      ) : null}

      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirm?.title ?? ""}
        description={confirm?.description ?? ""}
        confirmLabel={confirm?.confirmLabel ?? "确认"}
        danger={confirm?.danger}
        onClose={() => setConfirm(null)}
        onConfirm={async () => { await confirm?.run(); }}
      />
    </div>
  );
}

function TransactionRow({ row, flash, onEdit, onOpenDebt }: { row: Entity; flash: boolean; onEdit: () => void; onOpenDebt: () => void }) {
  const amountCents = Number(row.amount_cents ?? 0);
  if (row.is_debt_flow) {
    const flowIn = row.flow === "in";
    const isPrincipal = !row.payment_id;
    const label = row.debt_direction === "payable"
      ? (isPrincipal ? "借入" : "还款")
      : (isPrincipal ? "借出" : "收款");
    return (
      <button type="button" className={classNames("finance-row", flash && "is-flash")} onClick={onOpenDebt} title="到外债页面查看这笔记录">
        <span className="finance-cat-icon" data-tone={row.debt_direction === "payable" ? "coral" : "teal"}><HandCoins size={18} weight="duotone" /></span>
        <span className="finance-row-copy">
          <strong>{label} · {row.counterparty || "未填写对方"}</strong>
          <small>外债 · {row.account_name || "账户"}{row.note ? ` · ${row.note}` : ""}</small>
        </span>
        <span className={classNames("finance-row-amount", flowIn ? "is-in" : "is-out")}>{formatSignedCents(flowIn ? amountCents : -amountCents)}</span>
      </button>
    );
  }

  if (row.kind === "transfer") {
    return (
      <button type="button" className={classNames("finance-row", flash && "is-flash")} onClick={onEdit} aria-label={`编辑转账 ${formatCents(amountCents)}`}>
        <span className="finance-cat-icon" data-tone="sky"><ArrowsLeftRight size={18} weight="duotone" /></span>
        <span className="finance-row-copy">
          <strong>转账</strong>
          <small>{row.account_name || "?"} → {row.to_account_name || "?"}{row.note ? ` · ${row.note}` : ""}</small>
        </span>
        <span className="finance-row-amount is-neutral">{formatCents(amountCents)}</span>
      </button>
    );
  }

  const isExpense = row.kind === "expense";
  const title = row.category_name || (isExpense ? "支出" : "收入");
  const subtitle = [row.account_name, row.note].filter(Boolean).join(" · ");
  return (
    <button
      type="button"
      className={classNames("finance-row", flash && "is-flash")}
      onClick={onEdit}
      aria-label={`编辑${isExpense ? "支出" : "收入"} ${title} ${formatCents(amountCents)}`}
    >
      <CategoryIcon icon={row.category_icon} tone={row.category_color || "graphite"} />
      <span className="finance-row-copy">
        <strong>{title}</strong>
        <small>{subtitle || row.account_name || ""}</small>
      </span>
      <span className={classNames("finance-row-amount", isExpense ? "is-out" : "is-in")}>{isExpense ? formatSignedCents(-amountCents) : formatSignedCents(amountCents)}</span>
    </button>
  );
}

function EntryModal({
  transaction, initialKind, accounts, categories, recentCategoryIds, defaultAccountId, defaultDate, onClose, onSubmit, onDelete,
}: {
  transaction?: Entity;
  initialKind: EntryKind;
  accounts: FinanceAccount[];
  categories: Entity[];
  recentCategoryIds: string[];
  defaultAccountId: string;
  defaultDate: string;
  onClose: () => void;
  onSubmit: (values: Record<string, any>) => Promise<void>;
  onDelete?: () => void;
}) {
  const initialAccountId = String(transaction?.account_id ?? defaultAccountId ?? accounts[0]?.id ?? "");
  const [kind, setKind] = useState<EntryKind>(initialKind);
  const [amount, setAmount] = useState(transaction ? centsToInput(Number(transaction.amount_cents ?? 0)) : "");
  const [categoryId, setCategoryId] = useState(() => {
    if (transaction?.category_id) return String(transaction.category_id);
    if (initialKind === "transfer") return "";
    return readLastCategory(categories, initialKind);
  });
  const [accountId, setAccountId] = useState(initialAccountId);
  const [toAccountId, setToAccountId] = useState(() => {
    if (transaction?.to_account_id) return String(transaction.to_account_id);
    return accounts.find((account) => account.id !== initialAccountId)?.id ?? "";
  });
  const [occurredOn, setOccurredOn] = useState(() => String(transaction?.occurred_on ?? defaultDate));
  const [note, setNote] = useState(() => String(transaction?.note ?? ""));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const usageOrder = useMemo(() => new Map(recentCategoryIds.map((id, index) => [id, index])), [recentCategoryIds]);
  const visibleCategories = useMemo(() => {
    if (kind === "transfer") return [];
    return categories
      .filter((category) => category.kind === kind && !Number(category.is_hidden))
      .sort((a, b) => {
        const aUsage = usageOrder.get(String(a.id)) ?? 9999;
        const bUsage = usageOrder.get(String(b.id)) ?? 9999;
        return aUsage - bUsage || Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0);
      });
  }, [categories, kind, usageOrder]);

  const changeKind = (next: EntryKind) => {
    if (kind === next) return;
    setError("");
    setKind(next);
    if (next === "transfer") {
      setCategoryId("");
      if (!toAccountId || toAccountId === accountId) {
        const other = accounts.find((account) => account.id !== accountId);
        setToAccountId(other?.id ?? "");
      }
    } else {
      setCategoryId(readLastCategory(categories, next));
    }
  };

  const save = async () => {
    setError("");
    const cents = parseMoneyToCents(amount);
    if (cents === null) {
      setError("请输入大于 0 的金额，最多两位小数");
      return;
    }
    if (kind !== "transfer" && !categoryId) {
      setError("请选择一个分类");
      return;
    }
    if (!accountId) {
      setError(accounts.length ? "请选择账户" : "还没有账户，请先到「账户」里新增一个");
      return;
    }
    if (kind === "transfer" && !toAccountId) {
      setError("请选择转入账户");
      return;
    }
    if (kind === "transfer" && toAccountId === accountId) {
      setError("转出和转入不能是同一个账户");
      return;
    }
    if (!occurredOn) {
      setError("请选择日期");
      return;
    }
    setBusy(true);
    try {
      await onSubmit({
        kind,
        amount_cents: cents,
        occurred_on: occurredOn,
        account_id: accountId,
        to_account_id: kind === "transfer" ? toAccountId : null,
        category_id: kind === "transfer" ? null : categoryId,
        note,
      });
    } catch (saveError) {
      setError(messageOf(saveError));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title={transaction ? "编辑这一笔" : "记一笔"}
      description={transaction ? "改完保存即可；不想要了可以删掉，会进回收站。" : "先输金额，再点分类和账户；保存后自动记到对应日期。"}
      onClose={onClose}
      className="finance-entry-modal"
    >
      <form className="finance-entry-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <div className="segmented finance-kind-tabs" role="group" aria-label="账目类型">
          {(["expense", "income", "transfer"] as EntryKind[]).map((value) => (
            <button key={value} type="button" aria-pressed={kind === value} className={kind === value ? "active" : ""} onClick={() => changeKind(value)}>
              {KIND_LABELS[value]}
            </button>
          ))}
        </div>
        <div className="finance-amount-box">
          <span className="finance-currency">¥</span>
          <input
            className="finance-amount-input"
            aria-label="金额"
            inputMode="decimal"
            autoFocus
            placeholder="0.00"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </div>
        {kind === "transfer" ? (
          <p className="finance-transfer-hint">转账只是把钱从一个账户挪到另一个，不算收入，也不算支出。</p>
        ) : (
          <>
            <div className="finance-category-caption"><span>分类</span><small>{categoryId ? "选好了" : "点一个分类"}</small></div>
            <div className="finance-category-grid" role="group" aria-label="选择分类">
              {visibleCategories.length ? visibleCategories.map((category) => (
                <button
                  key={category.id}
                  type="button"
                  aria-pressed={categoryId === category.id}
                  className={classNames("finance-category-btn", categoryId === category.id && "is-active")}
                  onClick={() => setCategoryId(String(category.id))}
                >
                  <CategoryIcon icon={category.icon} tone={category.color} />
                  <span>{category.name}</span>
                </button>
              )) : <p className="finance-cat-empty">没有可用的分类</p>}
            </div>
          </>
        )}
        <div className="form-grid finance-entry-fields">
          {kind === "transfer" ? (
            <>
              <label className="form-field">
                <span>转出账户</span>
                <select value={accountId} onChange={(event) => setAccountId(event.target.value)}>
                  {accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                </select>
              </label>
              <label className="form-field">
                <span>转入账户</span>
                <select value={toAccountId} onChange={(event) => setToAccountId(event.target.value)}>
                  {accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                </select>
              </label>
            </>
          ) : (
            <label className="form-field">
              <span>账户</span>
              <select value={accountId} onChange={(event) => setAccountId(event.target.value)}>
                {accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
              </select>
            </label>
          )}
          <label className="form-field">
            <span>日期</span>
            <input type="date" value={occurredOn} onChange={(event) => setOccurredOn(event.target.value)} />
          </label>
          <label className="form-field form-field-wide">
            <span>备注（可选）</span>
            <input
              value={note}
              maxLength={200}
              placeholder={kind === "expense" ? "例如：午饭、打车、买日用品" : kind === "income" ? "例如：12 月工资" : "例如：工资卡转入微信"}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
        </div>
        {error ? <p className="finance-form-error" role="alert"><WarningCircle size={15} weight="fill" />{error}</p> : null}
        <footer className="modal-actions finance-modal-actions">
          <div>{transaction && onDelete ? <Button type="button" variant="ghost" className="danger-text" onClick={onDelete}><Trash size={16} />删除</Button> : null}</div>
          <div>
            <Button type="button" variant="ghost" onClick={onClose}>取消</Button>
            <Button type="submit" loading={busy}>{transaction ? "保存修改" : "保存"}</Button>
          </div>
        </footer>
      </form>
    </Modal>
  );
}

function AccountModal({ account, onClose, onSubmit }: {
  account?: FinanceAccount;
  onClose: () => void;
  onSubmit: (values: Record<string, any>) => Promise<void>;
}) {
  const [name, setName] = useState(() => String(account?.name ?? ""));
  const [type, setType] = useState(() => String(account?.type ?? "cash"));
  const [balance, setBalance] = useState(() => {
    if (!account) return "0.00";
    const cents = Number(account.initial_balance_cents ?? 0);
    return account.type === "credit" ? centsToInput(Math.abs(cents)) : centsToInput(cents);
  });
  const [note, setNote] = useState(() => String(account?.note ?? ""));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const changeType = (next: string) => {
    if (next === "credit" && balance.startsWith("-")) setBalance(balance.slice(1));
    setType(next);
  };

  const save = async () => {
    setError("");
    const text = name.trim();
    if (!text) {
      setError("请填写账户名称");
      return;
    }
    const cents = parseMoneyToCents(balance, { allowZero: true, allowNegative: type !== "credit" });
    if (cents === null) {
      setError(type === "credit" ? "请输入欠款金额（不小于 0）" : "余额格式不正确");
      return;
    }
    setBusy(true);
    try {
      await onSubmit({
        name: text,
        type,
        initial_balance_cents: type === "credit" ? -Math.abs(cents) : cents,
        note,
      });
    } catch (saveError) {
      setError(messageOf(saveError));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title={account ? "编辑账户" : "新增账户"}
      description={account ? "改余额只影响当前余额，不会改已有的流水。" : "先给账户起个名字；余额之后也可以随时改。"}
      onClose={onClose}
    >
      <form className="entity-form finance-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <div className="form-grid">
          <label className="form-field">
            <span>账户名称<em>必填</em></span>
            <input autoFocus value={name} maxLength={40} placeholder="例如：工资卡、招商银行" onChange={(event) => setName(event.target.value)} />
          </label>
          <label className="form-field">
            <span>账户类型</span>
            <select value={type} onChange={(event) => changeType(event.target.value)}>
              {Object.entries(ACCOUNT_TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className="form-field form-field-wide">
            <span>{type === "credit" ? "当前欠款（元）" : "当前余额（元）"}</span>
            <input inputMode="decimal" value={balance} placeholder="0.00" onChange={(event) => setBalance(event.target.value)} />
            <small>{type === "credit" ? "欠多少就填多少，系统会把它记为负数（负债）。" : "现在这个账户里有多少钱；可以填负数表示透支。"}</small>
          </label>
          <label className="form-field form-field-wide">
            <span>备注（可选）</span>
            <input value={note} maxLength={200} placeholder="例如：日常开销、工资到账" onChange={(event) => setNote(event.target.value)} />
          </label>
        </div>
        {error ? <p className="finance-form-error" role="alert"><WarningCircle size={15} weight="fill" />{error}</p> : null}
        <footer className="modal-actions finance-modal-actions">
          <div />
          <div>
            <Button type="button" variant="ghost" onClick={onClose}>取消</Button>
            <Button type="submit" loading={busy}>{account ? "保存修改" : "保存"}</Button>
          </div>
        </footer>
      </form>
    </Modal>
  );
}

function DebtModal({ debt, accounts, onClose, onSubmit }: {
  debt?: FinanceDebt;
  accounts: FinanceAccount[];
  onClose: () => void;
  onSubmit: (values: Record<string, any>) => Promise<void>;
}) {
  const today = localDate();
  const [direction, setDirection] = useState<DebtDirection>(() => (debt?.direction === "receivable" ? "receivable" : "payable"));
  const [counterparty, setCounterparty] = useState(() => String(debt?.counterparty ?? ""));
  const [principal, setPrincipal] = useState(() => (debt ? centsToInput(Number(debt.principal_cents ?? 0)) : ""));
  const [initialPaid, setInitialPaid] = useState("");
  const [startDate, setStartDate] = useState(() => String(debt?.start_date ?? today));
  const [dueDate, setDueDate] = useState(() => String(debt?.due_date ?? ""));
  const [accountId, setAccountId] = useState(() => String(debt?.account_id ?? ""));
  const [note, setNote] = useState(() => String(debt?.note ?? ""));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setError("");
    const text = counterparty.trim();
    if (!text) {
      setError("请填写对方是谁");
      return;
    }
    const principalCents = parseMoneyToCents(principal);
    if (principalCents === null) {
      setError("请输入大于 0 的借款金额，最多两位小数");
      return;
    }
    const paidCents = debt ? 0 : parseMoneyToCents(initialPaid || "0", { allowZero: true });
    if (paidCents === null) {
      setError("之前已还/已收金额格式不正确");
      return;
    }
    if (paidCents > principalCents) {
      setError("之前已还/已收金额不能超过借款金额");
      return;
    }
    if (!startDate) {
      setError("请选择借款日期");
      return;
    }
    if (dueDate && dueDate < startDate) {
      setError("到期日不能早于借款日期");
      return;
    }
    setBusy(true);
    try {
      const values: Record<string, any> = {
        direction,
        counterparty: text,
        principal_cents: principalCents,
        start_date: startDate,
        due_date: dueDate || null,
        account_id: accountId || null,
        note,
      };
      if (!debt) values.initial_paid_cents = paidCents;
      await onSubmit(values);
    } catch (saveError) {
      setError(messageOf(saveError));
    } finally {
      setBusy(false);
    }
  };

  const payable = direction === "payable";
  return (
    <Modal
      open
      title={debt ? "编辑外债" : "新增外债"}
      description="每笔借款单独记；之后可以分很多次还款或收款。"
      onClose={onClose}
    >
      <form className="entity-form finance-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <div className="form-grid">
          <div className="form-field form-field-wide">
            <span>方向</span>
            <div className="segmented finance-kind-tabs" role="group" aria-label="借款方向">
              <button type="button" aria-pressed={payable} className={payable ? "active" : ""} onClick={() => setDirection("payable")}>我欠别人（借入）</button>
              <button type="button" aria-pressed={!payable} className={!payable ? "active" : ""} onClick={() => setDirection("receivable")}>别人欠我（借出）</button>
            </div>
            <small>{payable ? "我向对方借了钱，需要还。" : "我借给对方钱，对方需要还我。"}</small>
          </div>
          <label className="form-field">
            <span>对方是谁<em>必填</em></span>
            <input autoFocus value={counterparty} maxLength={60} placeholder="例如：张三、XX 银行" onChange={(event) => setCounterparty(event.target.value)} />
          </label>
          <label className="form-field">
            <span>{payable ? "借了多少钱（元）" : "借出多少钱（元）"}<em>必填</em></span>
            <input inputMode="decimal" value={principal} placeholder="0.00" onChange={(event) => setPrincipal(event.target.value)} />
          </label>
          {!debt ? (
            <label className="form-field">
              <span>之前已经{payable ? "还" : "收"}了多少（可不填）</span>
              <input inputMode="decimal" value={initialPaid} placeholder="0.00" onChange={(event) => setInitialPaid(event.target.value)} />
              <small>旧债直接填已还/已收金额，剩余会自动算好。</small>
            </label>
          ) : (
            <div className="form-field">
              <span>已经{payable ? "还" : "收"}了</span>
              <strong className="finance-debt-existing-paid">{formatCents(Number(debt.paid_cents ?? 0))}</strong>
              <small>在下方「{payable ? "还款" : "收款"}记录」里管理每一次。</small>
            </div>
          )}
          <label className="form-field">
            <span>借款日期<em>必填</em></span>
            <input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} />
          </label>
          <label className="form-field">
            <span>到期日（可不填）</span>
            <input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
          </label>
          <label className="form-field form-field-wide">
            <span>这笔钱走哪个账户（可不选）</span>
            <select value={accountId} onChange={(event) => setAccountId(event.target.value)}>
              <option value="">不关联账户</option>
              {accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
            </select>
            <small>{payable ? "选了表示借来的钱进了这个账户，余额会增加；以后还款时也可能从账户里扣。" : "选了表示借出去的钱从这个账户扣出，余额会减少；以后收款时也可能进这个账户。"}</small>
          </label>
          <label className="form-field form-field-wide">
            <span>备注（可选）</span>
            <textarea rows={2} value={note} maxLength={500} placeholder="例如：借来周转、约定下个月还" onChange={(event) => setNote(event.target.value)} />
          </label>
        </div>
        {error ? <p className="finance-form-error" role="alert"><WarningCircle size={15} weight="fill" />{error}</p> : null}
        <footer className="modal-actions finance-modal-actions">
          <div />
          <div>
            <Button type="button" variant="ghost" onClick={onClose}>取消</Button>
            <Button type="submit" loading={busy}>{debt ? "保存修改" : "保存"}</Button>
          </div>
        </footer>
      </form>
    </Modal>
  );
}

function PaymentModal({ debt, accounts, onClose, onSubmit }: {
  debt: FinanceDebt;
  accounts: FinanceAccount[];
  onClose: () => void;
  onSubmit: (values: Record<string, any>) => Promise<void>;
}) {
  const today = localDate();
  const payable = debt.direction === "payable";
  const remaining = Number(debt.remaining_cents ?? 0);
  const [amount, setAmount] = useState("");
  const [paidOn, setPaidOn] = useState(today);
  const [accountId, setAccountId] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setError("");
    const cents = parseMoneyToCents(amount);
    if (cents === null) {
      setError(`请输入大于 0 的${payable ? "还款" : "收款"}金额，最多两位小数`);
      return;
    }
    if (cents > remaining) {
      setError(`这次金额超过了还剩的 ${formatCents(remaining)}`);
      return;
    }
    if (!paidOn) {
      setError("请选择日期");
      return;
    }
    setBusy(true);
    try {
      await onSubmit({ amount_cents: cents, paid_on: paidOn, account_id: accountId || null, note });
    } catch (saveError) {
      setError(messageOf(saveError));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title={`${payable ? "还一笔" : "收一笔"} · ${debt.counterparty}`}
      description={`还剩 ${formatCents(remaining)}；可以只还一部分。`}
      onClose={onClose}
    >
      <form className="entity-form finance-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <div className="form-grid">
          <label className="form-field">
            <span>
              {payable ? "这次还多少（元）" : "这次收多少（元）"}
              <button type="button" className="finance-link-button" onClick={() => setAmount(centsToInput(remaining))}>全部 {formatCents(remaining)}</button>
            </span>
            <input autoFocus inputMode="decimal" value={amount} placeholder="0.00" onChange={(event) => setAmount(event.target.value)} />
          </label>
          <label className="form-field">
            <span>日期</span>
            <input type="date" value={paidOn} onChange={(event) => setPaidOn(event.target.value)} />
          </label>
          <label className="form-field form-field-wide">
            <span>{payable ? "从哪个账户付（可不选）" : "收到哪个账户（可不选）"}</span>
            <select value={accountId} onChange={(event) => setAccountId(event.target.value)}>
              <option value="">不关联账户</option>
              {accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
            </select>
            <small>{payable ? "选了会自动减少该账户余额，但不算日常支出（避免和支出重复统计）。" : "选了会自动增加该账户余额，但不算日常收入。"}</small>
          </label>
          <label className="form-field form-field-wide">
            <span>备注（可选）</span>
            <input value={note} maxLength={200} placeholder={payable ? "例如：微信转账还了一部分" : "例如：对方微信转回"} onChange={(event) => setNote(event.target.value)} />
          </label>
        </div>
        {error ? <p className="finance-form-error" role="alert"><WarningCircle size={15} weight="fill" />{error}</p> : null}
        <footer className="modal-actions finance-modal-actions">
          <div />
          <div>
            <Button type="button" variant="ghost" onClick={onClose}>取消</Button>
            <Button type="submit" loading={busy}>{payable ? "记下这笔还款" : "记下这笔收款"}</Button>
          </div>
        </footer>
      </form>
    </Modal>
  );
}
