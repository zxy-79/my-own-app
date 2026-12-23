// @vitest-environment node
import fs from "node:fs";
import JSZip from "jszip";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../../server/app.js";
import { makeTestDirectory, removeTestDirectory } from "../helpers.js";

let directory = "";
afterEach(() => { if (directory) removeTestDirectory(directory); directory = ""; });

async function start(label: string) {
  directory = makeTestDirectory(label);
  return buildApp({ dataDir: directory, autoBackup: false });
}

describe("finance module", () => {
  it("seeds default accounts and categories, and keeps finance data out of the main state payload", async () => {
    const app = await start("finance-seed");
    try {
      const boot = await app.inject({ method: "GET", url: "/api/finance/bootstrap" });
      expect(boot.statusCode).toBe(200);
      const data = boot.json().data;
      expect(data.accounts).toHaveLength(5);
      expect(data.accounts.every((account: any) => account.balance_cents === 0)).toBe(true);
      expect(data.categories.map((category: any) => category.name)).toEqual(expect.arrayContaining(["餐饮", "工资"]));
      expect(data.debts).toEqual([]);
      expect(data.overview.net_worth_cents).toBe(0);

      const state = await app.inject({ method: "GET", url: "/api/state" });
      expect(state.json().data.financeTransactions).toEqual([]);
      expect(state.json().data.financeAccounts).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it("keeps balances and monthly summaries right across income, expense, transfers and deletes", async () => {
    const app = await start("finance-transactions");
    try {
      const setInitial = await app.inject({ method: "PATCH", url: "/api/finance/accounts/acc-wechat", payload: { initial_balance_cents: 100_000 } });
      expect(setInitial.statusCode).toBe(200);

      const expense = await app.inject({
        method: "POST",
        url: "/api/finance/transactions",
        payload: { kind: "expense", amount_cents: 3_000, occurred_on: "2026-12-03", account_id: "acc-wechat", category_id: "cat-exp-food", note: "午饭" },
      });
      expect(expense.statusCode).toBe(201);
      await app.inject({
        method: "POST",
        url: "/api/finance/transactions",
        payload: { kind: "income", amount_cents: 50_000, occurred_on: "2026-12-05", account_id: "acc-wechat", category_id: "cat-inc-salary", note: "工资" },
      });
      const transfer = await app.inject({
        method: "POST",
        url: "/api/finance/transactions",
        payload: { kind: "transfer", amount_cents: 20_000, occurred_on: "2026-12-06", account_id: "acc-wechat", to_account_id: "acc-bank", note: "" },
      });
      expect(transfer.statusCode).toBe(201);

      const month = await app.inject({ method: "GET", url: "/api/finance/months/2026-12" });
      expect(month.json().data.summary).toEqual({ income_cents: 50_000, expense_cents: 3_000, balance_cents: 47_000 });
      expect(month.json().data.transactions).toHaveLength(3);

      let boot = (await app.inject({ method: "GET", url: "/api/finance/bootstrap" })).json().data;
      expect(boot.accounts.find((account: any) => account.id === "acc-wechat").balance_cents).toBe(127_000);
      expect(boot.accounts.find((account: any) => account.id === "acc-bank").balance_cents).toBe(20_000);
      expect(boot.overview.net_worth_cents).toBe(147_000);

      const mismatch = await app.inject({
        method: "POST",
        url: "/api/finance/transactions",
        payload: { kind: "expense", amount_cents: 100, occurred_on: "2026-12-07", account_id: "acc-wechat", category_id: "cat-inc-salary" },
      });
      expect(mismatch.statusCode).toBe(400);
      const sameAccount = await app.inject({
        method: "POST",
        url: "/api/finance/transactions",
        payload: { kind: "transfer", amount_cents: 100, occurred_on: "2026-12-07", account_id: "acc-wechat", to_account_id: "acc-wechat" },
      });
      expect(sameAccount.statusCode).toBe(400);
      const zeroAmount = await app.inject({
        method: "POST",
        url: "/api/finance/transactions",
        payload: { kind: "expense", amount_cents: 0, occurred_on: "2026-12-07", account_id: "acc-wechat", category_id: "cat-exp-food" },
      });
      expect(zeroAmount.statusCode).toBe(400);

      const blockedDelete = await app.inject({ method: "DELETE", url: "/api/finance/accounts/acc-wechat" });
      expect(blockedDelete.statusCode).toBe(400);
      const unusedDelete = await app.inject({ method: "DELETE", url: "/api/finance/accounts/acc-alipay" });
      expect(unusedDelete.statusCode).toBe(200);

      const transactionId = expense.json().data.id;
      const deleted = await app.inject({ method: "DELETE", url: `/api/finance/transactions/${transactionId}` });
      expect(deleted.statusCode).toBe(200);
      boot = (await app.inject({ method: "GET", url: "/api/finance/bootstrap" })).json().data;
      expect(boot.accounts.find((account: any) => account.id === "acc-wechat").balance_cents).toBe(130_000);
      const afterDelete = await app.inject({ method: "GET", url: "/api/finance/months/2026-12" });
      expect(afterDelete.json().data.summary).toEqual({ income_cents: 50_000, expense_cents: 0, balance_cents: 50_000 });

      const directWrite = await app.inject({ method: "POST", url: "/api/collections/financeTransactions", payload: { kind: "expense" } });
      expect(directWrite.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it("handles partial debt payments in both directions without counting them as income or expense", async () => {
    const app = await start("finance-debts");
    try {
      const debtResponse = await app.inject({
        method: "POST",
        url: "/api/finance/debts",
        payload: {
          direction: "payable", counterparty: "张三", principal_cents: 100_000, start_date: "2026-12-01",
          due_date: "2027-01-01", account_id: "acc-wechat", note: "周转", initial_paid_cents: 20_000,
        },
      });
      expect(debtResponse.statusCode).toBe(201);
      const debt = debtResponse.json().data;
      expect(debt.paid_cents).toBe(20_000);
      expect(debt.remaining_cents).toBe(80_000);

      let boot = (await app.inject({ method: "GET", url: "/api/finance/bootstrap" })).json().data;
      expect(boot.accounts.find((account: any) => account.id === "acc-wechat").balance_cents).toBe(100_000);
      expect(boot.overview.net_worth_cents).toBe(20_000);

      const payment = await app.inject({
        method: "POST",
        url: `/api/finance/debts/${debt.id}/payments`,
        payload: { amount_cents: 30_000, paid_on: "2026-12-10", account_id: "acc-wechat", note: "先还一部分" },
      });
      expect(payment.statusCode).toBe(201);
      boot = (await app.inject({ method: "GET", url: "/api/finance/bootstrap" })).json().data;
      expect(boot.debts.find((item: any) => item.id === debt.id)).toMatchObject({ paid_cents: 50_000, remaining_cents: 50_000 });
      expect(boot.accounts.find((account: any) => account.id === "acc-wechat").balance_cents).toBe(70_000);
      expect(boot.overview.net_worth_cents).toBe(20_000);

      const month = await app.inject({ method: "GET", url: "/api/finance/months/2026-12" });
      expect(month.json().data.summary).toEqual({ income_cents: 0, expense_cents: 0, balance_cents: 0 });
      expect(month.json().data.transactions.filter((row: any) => row.kind === "debt")).toHaveLength(2);

      const overpay = await app.inject({
        method: "POST",
        url: `/api/finance/debts/${debt.id}/payments`,
        payload: { amount_cents: 60_000, paid_on: "2026-12-11" },
      });
      expect(overpay.statusCode).toBe(400);
      const lowerThanPaid = await app.inject({ method: "PATCH", url: `/api/finance/debts/${debt.id}`, payload: { principal_cents: 40_000 } });
      expect(lowerThanPaid.statusCode).toBe(400);

      const receivable = await app.inject({
        method: "POST",
        url: "/api/finance/debts",
        payload: { direction: "receivable", counterparty: "李四", principal_cents: 50_000, start_date: "2026-12-02", account_id: "acc-bank" },
      });
      expect(receivable.statusCode).toBe(201);
      await app.inject({
        method: "POST",
        url: `/api/finance/debts/${receivable.json().data.id}/payments`,
        payload: { amount_cents: 20_000, paid_on: "2026-12-12", account_id: "acc-bank" },
      });
      boot = (await app.inject({ method: "GET", url: "/api/finance/bootstrap" })).json().data;
      expect(boot.accounts.find((account: any) => account.id === "acc-bank").balance_cents).toBe(-30_000);
      expect(boot.overview).toMatchObject({ payable_cents: 50_000, receivable_cents: 30_000, net_worth_cents: 20_000 });

      // 删除我欠别人的那笔：它的本金和还款对账户的影响一起停止，但其他人欠我的不受影响。
      const deleted = await app.inject({ method: "DELETE", url: `/api/finance/debts/${debt.id}` });
      expect(deleted.statusCode).toBe(200);
      boot = (await app.inject({ method: "GET", url: "/api/finance/bootstrap" })).json().data;
      expect(boot.debts.some((item: any) => item.id === debt.id)).toBe(false);
      expect(boot.accounts.find((account: any) => account.id === "acc-wechat").balance_cents).toBe(0);
      expect(boot.overview).toMatchObject({ payable_cents: 0, receivable_cents: 30_000, net_worth_cents: 0 });

      // 从回收站恢复后，本金、还款和余额都回来。
      const restore = await app.inject({ method: "POST", url: `/api/collections/financeDebts/${debt.id}/restore` });
      expect(restore.statusCode).toBe(200);
      boot = (await app.inject({ method: "GET", url: "/api/finance/bootstrap" })).json().data;
      expect(boot.accounts.find((account: any) => account.id === "acc-wechat").balance_cents).toBe(70_000);
      expect(boot.overview.net_worth_cents).toBe(20_000);
    } finally {
      await app.close();
    }
  });

  it("uses the recycle bin and export for finance data", async () => {
    const app = await start("finance-trash-export");
    try {
      const created = await app.inject({
        method: "POST",
        url: "/api/finance/transactions",
        payload: { kind: "expense", amount_cents: 3_000, occurred_on: "2026-12-03", account_id: "acc-wechat", category_id: "cat-exp-food", note: "午饭" },
      });
      const id = created.json().data.id;
      await app.inject({ method: "DELETE", url: `/api/finance/transactions/${id}` });
      const state = await app.inject({ method: "GET", url: "/api/state" });
      const trash = state.json().data.trash.find((item: any) => item.entity_id === id);
      expect(trash).toMatchObject({ collection: "financeTransactions" });
      expect(trash.display_title).toContain("支出 ¥30.00");
      expect(state.json().data.financeTransactions).toEqual([]);

      const restored = await app.inject({ method: "POST", url: `/api/collections/financeTransactions/${id}/restore` });
      expect(restored.statusCode).toBe(200);
      const month = await app.inject({ method: "GET", url: "/api/finance/months/2026-12" });
      expect(month.json().data.transactions.map((row: any) => row.id)).toContain(id);

      const exported = await app.inject({ method: "POST", url: "/api/export" });
      expect(exported.statusCode).toBe(201);
      const result = exported.json().data;
      const zip = await JSZip.loadAsync(fs.readFileSync(result.path));
      expect(zip.file("csv/financeTransactions.csv")).not.toBeNull();
      const allData = JSON.parse(await zip.file("all-data.json")!.async("string"));
      expect(allData.financeTransactions).toHaveLength(1);
      expect(allData.financeAccounts).toHaveLength(5);
    } finally {
      await app.close();
    }
  });
});
