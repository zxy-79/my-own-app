import type { CollectionName, WorkspaceState, DashboardData, BackupRecord, Entity } from "./types";

export type FinanceAccount = Entity & { balance_cents: number };
export type FinanceDebt = Entity & { paid_cents: number; remaining_cents: number; payments: Entity[] };
export type FinanceBootstrap = {
  accounts: FinanceAccount[];
  categories: Entity[];
  debts: FinanceDebt[];
  overview: {
    accounts_total_cents: number;
    receivable_cents: number;
    payable_cents: number;
    net_worth_cents: number;
  };
};
export type FinanceMonth = {
  month: string;
  transactions: Entity[];
  summary: { income_cents: number; expense_cents: number; balance_cents: number };
};

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

// 请求最多等 12 秒：超时就明确报错，不让界面「卡住没反应」
const REQUEST_TIMEOUT = 12000;

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  // 没网时立刻告诉用户，不要干等超时
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    const message = "当前没有网络连接，请连上网后重试";
    window.dispatchEvent(new CustomEvent("muzi:error", { detail: message }));
    throw new ApiError(message, 0);
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      signal: init?.signal ?? controller.signal,
      headers: init?.body ? { "Content-Type": "application/json", ...init.headers } : init?.headers,
    });
  } catch (error) {
    const aborted = error instanceof DOMException && error.name === "AbortError";
    const message = aborted ? "网络超时：12 秒没有响应，请检查网络后重试" : "网络异常，请稍后重试";
    window.dispatchEvent(new CustomEvent("muzi:error", { detail: message }));
    throw new ApiError(message, 0);
  } finally {
    window.clearTimeout(timer);
  }
  if (!response.ok) {
    // 会话过期或未登录时，通知上层回到登录页
    if (response.status === 401) window.dispatchEvent(new Event("muzi:unauthorized"));
    const result = await response.json().catch(() => null);
    throw new ApiError(result?.error?.message ?? `操作失败（${response.status}）`, response.status);
  }
  if (response.status === 204) return undefined as T;
  const result = await response.json();
  return result.data as T;
}

export const api = {
  authStatus: () => request<{ pinSet: boolean; authenticated: boolean }>("/api/auth/status"),
  authSetup: (pin: string) => request<{ ok: boolean }>("/api/auth/setup", { method: "POST", body: JSON.stringify({ pin }) }),
  authLogin: (pin: string) => request<{ ok: boolean }>("/api/auth/login", { method: "POST", body: JSON.stringify({ pin }) }),
  authChange: (pin: string) => request<{ ok: boolean }>("/api/auth/change", { method: "POST", body: JSON.stringify({ pin }) }),
  authLogout: () => request<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),
  state: () => request<WorkspaceState>("/api/state"),
  dashboard: (date: string) => request<DashboardData>(`/api/dashboard?date=${encodeURIComponent(date)}`),
  search: (query: string) => request<Entity[]>(`/api/search?q=${encodeURIComponent(query)}`),
  create: (collection: CollectionName, input: Record<string, any>) =>
    request<Entity>(`/api/collections/${collection}`, { method: "POST", body: JSON.stringify(input) }),
  update: (collection: CollectionName, id: string, input: Record<string, any>) =>
    request<Entity>(`/api/collections/${collection}/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
  remove: (collection: CollectionName, id: string) =>
    request<Entity>(`/api/collections/${collection}/${id}`, { method: "DELETE" }),
  restore: (collection: CollectionName, id: string) =>
    request<Entity>(`/api/collections/${collection}/${id}/restore`, { method: "POST" }),
  permanentDelete: (collection: CollectionName, id: string) =>
    request<void>(`/api/collections/${collection}/${id}/permanent`, { method: "DELETE" }),
  completePlan: (id: string) => request<Entity>(`/api/plan-items/${id}/complete`, { method: "POST" }),
  reopenPlan: (id: string) => request<Entity>(`/api/plan-items/${id}/reopen`, { method: "POST" }),
  startTimer: (input: { title: string; source?: string; ref_type?: string; ref_id?: string }) =>
    request<Entity>("/api/timer/start", { method: "POST", body: JSON.stringify(input) }),
  finishTimer: (mode: "pause" | "stop") =>
    request<Entity>("/api/timer/finish", { method: "POST", body: JSON.stringify({ mode }) }),
  emptyTrash: () => request<{ removed: number }>("/api/trash/empty", { method: "POST" }),
  uploadImage: (data: string) => request<{ url: string; bytes: number }>("/api/uploads", { method: "POST", body: JSON.stringify({ data }) }),
  getDaySummary: (date: string) => request<Entity>(`/api/day-summaries/${date}`),
  saveDaySummary: (date: string) => request<Entity>(`/api/day-summaries/${date}`, { method: "POST" }),
  linkStudyPoint: (pointId: string, name: string, date: string) =>
    request<Entity>("/api/collections/planItems", {
      method: "POST",
      body: JSON.stringify({
        title: `复习 · ${name}`,
        plan_date: date,
        priority: "medium",
        source_module: "study",
        source_entity_type: "study_point",
        source_entity_id: pointId,
        complete_source: 1,
      }),
    }),
  postponePlan: (id: string, date: string) =>
    request<Entity>(`/api/plan-items/${id}/postpone`, { method: "POST", body: JSON.stringify({ date }) }),
  getReview: (date: string) => request<Entity | null>(`/api/daily-reviews/${date}`),
  setReview: (date: string, content: string) =>
    request<Entity>(`/api/daily-reviews/${date}`, { method: "PUT", body: JSON.stringify({ content }) }),
  convertMemo: (id: string, collection: CollectionName, fields: Record<string, any>) =>
    request<Entity>(`/api/quick-memos/${id}/convert`, { method: "POST", body: JSON.stringify({ collection, fields }) }),
  settings: () => request<Record<string, any>>("/api/settings"),
  saveSettings: (input: Record<string, any>) => request<Record<string, any>>("/api/settings", { method: "PUT", body: JSON.stringify(input) }),
  systemStatus: () => request<Record<string, any>>("/api/system/status"),
  saveNow: () => request<{ savedAt: string; database: string; dataFile: string }>("/api/system/save", { method: "POST" }),
  saveAndExit: () => request<{ savedAt: string; database: string; dataFile: string; exiting: boolean }>("/api/system/save-and-exit", { method: "POST" }),
  openDataDirectory: () => request<Record<string, any>>("/api/system/open-data-directory", { method: "POST" }),
  openPath: (path: string) => request<Record<string, any>>("/api/system/open-path", { method: "POST", body: JSON.stringify({ path }) }),
  backups: () => request<BackupRecord[]>("/api/backups"),
  createBackup: (label = "", keep = false) => request<BackupRecord>("/api/backups", { method: "POST", body: JSON.stringify({ label, keep }) }),
  updateBackup: (id: string, input: { label?: string; keep?: boolean }) => request<BackupRecord>(`/api/backups/${id}/metadata`, { method: "PATCH", body: JSON.stringify(input) }),
  restoreBackup: (id: string) => request<{ restored: boolean }>(`/api/backups/${id}/restore`, { method: "POST" }),
  exportAll: () => request<{ filename: string; path: string; size: number; downloadUrl: string }>("/api/export", { method: "POST" }),
  financeBootstrap: () => request<FinanceBootstrap>("/api/finance/bootstrap"),
  financeMonth: (month: string) => request<FinanceMonth>(`/api/finance/months/${encodeURIComponent(month)}`),
  createFinanceTransaction: (input: Record<string, any>) =>
    request<Entity>("/api/finance/transactions", { method: "POST", body: JSON.stringify(input) }),
  updateFinanceTransaction: (id: string, input: Record<string, any>) =>
    request<Entity>(`/api/finance/transactions/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
  deleteFinanceTransaction: (id: string) =>
    request<Entity>(`/api/finance/transactions/${id}`, { method: "DELETE" }),
  createFinanceAccount: (input: Record<string, any>) =>
    request<Entity>("/api/finance/accounts", { method: "POST", body: JSON.stringify(input) }),
  updateFinanceAccount: (id: string, input: Record<string, any>) =>
    request<Entity>(`/api/finance/accounts/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
  deleteFinanceAccount: (id: string) =>
    request<Entity>(`/api/finance/accounts/${id}`, { method: "DELETE" }),
  createFinanceDebt: (input: Record<string, any>) =>
    request<FinanceDebt>("/api/finance/debts", { method: "POST", body: JSON.stringify(input) }),
  updateFinanceDebt: (id: string, input: Record<string, any>) =>
    request<FinanceDebt>(`/api/finance/debts/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
  deleteFinanceDebt: (id: string) =>
    request<Entity>(`/api/finance/debts/${id}`, { method: "DELETE" }),
  createFinancePayment: (debtId: string, input: Record<string, any>) =>
    request<Entity>(`/api/finance/debts/${debtId}/payments`, { method: "POST", body: JSON.stringify(input) }),
  deleteFinancePayment: (id: string) =>
    request<Entity>(`/api/finance/debt-payments/${id}`, { method: "DELETE" }),
};
