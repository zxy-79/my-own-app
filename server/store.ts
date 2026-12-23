import { randomUUID } from "node:crypto";
import type { DatabaseManager } from "./database.js";
import {
  collectionDefinitions,
  FINANCE_COLLECTIONS,
  isFinanceCollection,
  type CollectionName,
  sourceCollectionByType,
} from "./collections.js";

export type Entity = Record<string, any>;

export class ValidationError extends Error {
  statusCode = 400;
}

export class NotFoundError extends Error {
  statusCode = 404;
}

export class AppStore {
  constructor(public readonly manager: DatabaseManager) {}

  list(name: CollectionName, includeDeleted = false): Entity[] {
    const definition = collectionDefinitions[name];
    const where = includeDeleted ? "" : " WHERE deleted_at IS NULL";
    return this.manager.db.prepare(`SELECT * FROM ${definition.table}${where} ORDER BY created_at DESC`).all() as Entity[];
  }

  get(name: CollectionName, id: string, includeDeleted = false): Entity {
    const definition = collectionDefinitions[name];
    const row = this.manager.db
      .prepare(`SELECT * FROM ${definition.table} WHERE id = ?${includeDeleted ? "" : " AND deleted_at IS NULL"}`)
      .get(id) as Entity | undefined;
    if (!row) throw new NotFoundError("没有找到这条记录");
    return row;
  }

  create(name: CollectionName, input: Entity): Entity {
    const definition = collectionDefinitions[name];
    const clean = this.sanitize(name, input);
    this.requireFields(definition.required, clean);
    const now = new Date().toISOString();
    const row: Entity = { id: randomUUID(), ...clean, created_at: now, updated_at: now };
    const columns = Object.keys(row);
    const placeholders = columns.map(() => "?").join(", ");
    this.manager.db
      .prepare(`INSERT INTO ${definition.table} (${columns.join(", ")}) VALUES (${placeholders})`)
      .run(...columns.map((column) => row[column] ?? null));
    return this.get(name, row.id);
  }

  update(name: CollectionName, id: string, input: Entity): Entity {
    const definition = collectionDefinitions[name];
    this.get(name, id, true);
    const clean = this.sanitize(name, input);
    if (Object.keys(clean).length === 0) throw new ValidationError("没有可更新的内容");
    clean.updated_at = new Date().toISOString();
    const columns = Object.keys(clean);
    this.manager.db
      .prepare(`UPDATE ${definition.table} SET ${columns.map((column) => `${column} = ?`).join(", ")} WHERE id = ?`)
      .run(...columns.map((column) => clean[column] ?? null), id);
    return this.get(name, id, true);
  }

  /** 用给定的 id 插入或更新一行，供手机端导入使用（保留客户端的 id 与时间戳）。 */
  upsert(name: CollectionName, input: Entity): Entity {
    const definition = collectionDefinitions[name];
    const id = String(input.id ?? "");
    if (!id) throw new ValidationError("缺少 id");
    const clean = this.sanitize(name, input);
    const now = new Date().toISOString();
    const createdAt = typeof input.created_at === "string" ? input.created_at : now;
    const updatedAt = typeof input.updated_at === "string" ? input.updated_at : now;
    const deletedAt = input.deleted ? now : null;
    const existing = this.manager.db.prepare(`SELECT id FROM ${definition.table} WHERE id = ?`).get(id) as { id?: string } | undefined;
    if (existing) {
      const payload: Entity = { ...clean, updated_at: updatedAt, deleted_at: deletedAt };
      const columns = Object.keys(payload);
      this.manager.db
        .prepare(`UPDATE ${definition.table} SET ${columns.map((column) => `${column} = ?`).join(", ")} WHERE id = ?`)
        .run(...columns.map((column) => payload[column] ?? null), id);
      return this.get(name, id, true);
    }
    const row: Entity = { id, ...clean, created_at: createdAt, updated_at: updatedAt, deleted_at: deletedAt };
    const columns = Object.keys(row);
    this.manager.db
      .prepare(`INSERT INTO ${definition.table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`)
      .run(...columns.map((column) => row[column] ?? null));
    return this.get(name, id, true);
  }
  softDelete(name: CollectionName, id: string): Entity {
    const definition = collectionDefinitions[name];
    const row = this.get(name, id);
    const now = new Date().toISOString();
    this.manager.db.transaction(() => {
      this.manager.db.prepare(`UPDATE ${definition.table} SET deleted_at = ?, updated_at = ? WHERE id = ?`).run(now, now, id);
      this.manager.db
        .prepare(`INSERT INTO trash_entries(id, collection, entity_id, display_title, deleted_at)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(collection, entity_id) DO UPDATE SET display_title = excluded.display_title, deleted_at = excluded.deleted_at`)
        .run(randomUUID(), name, id, this.trashTitle(name, row), now);
    })();
    return this.get(name, id, true);
  }

  /** 删进回收站时展示给用户看的标题；财务记录没有统一标题字段，这里拼一个更易认的。 */
  private trashTitle(name: CollectionName, row: Entity): string {
    const money = (Number(row.amount_cents ?? 0) / 100).toFixed(2);
    if (name === "financeTransactions") {
      const kind = row.kind === "expense" ? "支出" : row.kind === "income" ? "收入" : "转账";
      return `${kind} ¥${money}${row.occurred_on ? ` · ${row.occurred_on}` : ""}`;
    }
    if (name === "financeDebtPayments") {
      return `外债收付 ¥${money}${row.paid_on ? ` · ${row.paid_on}` : ""}`;
    }
    return String(row[collectionDefinitions[name].title] ?? "未命名记录");
  }

  restore(name: CollectionName, id: string): Entity {
    const definition = collectionDefinitions[name];
    const now = new Date().toISOString();
    this.manager.db.transaction(() => {
      this.manager.db.prepare(`UPDATE ${definition.table} SET deleted_at = NULL, updated_at = ? WHERE id = ?`).run(now, id);
      this.manager.db.prepare("DELETE FROM trash_entries WHERE collection = ? AND entity_id = ?").run(name, id);
    })();
    return this.get(name, id);
  }

  permanentDelete(name: CollectionName, id: string): void {
    const definition = collectionDefinitions[name];
    this.manager.db.transaction(() => {
      this.manager.db.prepare(`DELETE FROM ${definition.table} WHERE id = ? AND deleted_at IS NOT NULL`).run(id);
      this.manager.db.prepare("DELETE FROM trash_entries WHERE collection = ? AND entity_id = ?").run(name, id);
    })();
  }

  trash(): Entity[] {
    return this.manager.db.prepare("SELECT * FROM trash_entries ORDER BY deleted_at DESC").all() as Entity[];
  }

  getSettings(): Record<string, any> {
    const rows = this.manager.db.prepare("SELECT key, value FROM settings").all() as Array<{ key: string; value: string }>;
    return Object.fromEntries(rows.map((row) => {
      try {
        return [row.key, JSON.parse(row.value)];
      } catch {
        return [row.key, row.value];
      }
    }));
  }

  setSettings(input: Record<string, any>): Record<string, any> {
    const statement = this.manager.db.prepare(`INSERT INTO settings(key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`);
    const now = new Date().toISOString();
    this.manager.db.transaction(() => {
      for (const [key, value] of Object.entries(input)) {
        statement.run(key, JSON.stringify(value), now);
      }
    })();
    return this.getSettings();
  }

  getDailyReview(date: string): Entity | null {
    return (this.manager.db.prepare("SELECT * FROM daily_reviews WHERE review_date = ?").get(date) as Entity | undefined) ?? null;
  }

  setDailyReview(date: string, content: string): Entity {
    const now = new Date().toISOString();
    this.manager.db.prepare(`INSERT INTO daily_reviews(review_date, content, created_at, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(review_date) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at`)
      .run(date, content, now, now);
    return this.getDailyReview(date)!;
  }

  /**
   * 整包状态给界面首页用。财务流水会越记越多，默认不塞进整包（改为财务接口单独取）；
   * 备份导出时才 includeFinance=true，把完整数据写进 all-data.json。
   */
  state(includeFinance = false): Record<string, any> {
    const names = (Object.keys(collectionDefinitions) as CollectionName[])
      .filter((name) => includeFinance || !isFinanceCollection(name));
    const collections = Object.fromEntries(names.map((name) => [name, this.list(name)]));
    if (!includeFinance) {
      for (const name of FINANCE_COLLECTIONS) collections[name] = [];
    }
    collections.planItems = (collections.planItems as Entity[]).map((item) => ({
      ...item,
      display_title: this.sourceTitle(item.source_entity_type, item.source_entity_id) || item.title,
    }));
    return {
      ...collections,
      settings: this.getSettings(),
      trash: this.trash(),
    };
  }

  search(query: string): Entity[] {
    const normalized = query.trim();
    if (!normalized) return [];
    const results: Entity[] = [];
    for (const [name, definition] of Object.entries(collectionDefinitions) as Array<[CollectionName, (typeof collectionDefinitions)[CollectionName]]>) {
      if (definition.search.length === 0) continue;
      const where = definition.search.map((field) => `${field} LIKE ?`).join(" OR ");
      const rows = this.manager.db
        .prepare(`SELECT id, ${definition.title} AS title, updated_at FROM ${definition.table} WHERE deleted_at IS NULL AND (${where}) ORDER BY updated_at DESC LIMIT 20`)
        .all(...definition.search.map(() => `%${normalized}%`)) as Entity[];
      results.push(...rows.map((row) => ({ ...row, collection: name, module: definition.module })));
    }
    return results;
  }

  sourceTitle(type: string | null, id: string | null): string | null {
    if (!type || !id) return null;
    const collection = sourceCollectionByType[type];
    if (!collection) return null;
    try {
      const row = this.get(collection, id);
      const label = String(row[collectionDefinitions[collection].title] ?? "");
      // 计划行里需要看得出这条是面试还是复习，而不只是来源记录的名字。
      if (type === "application") return `面试 · ${label}`;
      if (type === "study_point") return `复习 · ${label}`;
      return label;
    } catch {
      return null;
    }
  }

  private sanitize(name: CollectionName, input: Entity): Entity {
    const allowed = new Set<string>(collectionDefinitions[name].fields);
    return Object.fromEntries(
      Object.entries(input)
        .filter(([key]) => allowed.has(key))
        .map(([key, value]) => [key, typeof value === "string" ? value.trim() : value]),
    );
  }

  private requireFields(required: readonly string[], input: Entity): void {
    const missing = required.filter((field) => input[field] === undefined || input[field] === null || input[field] === "");
    if (missing.length) throw new ValidationError(`请填写必填内容：${missing.join("、")}`);
  }
}
