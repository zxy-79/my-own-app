const DB_NAME = "muzi-mobile";
const DB_VERSION = 1;

export type StoreName = "plans" | "entries" | "meta";

let cached: Promise<IDBDatabase> | null = null;

export function openDb(): Promise<IDBDatabase> {
  if (cached) return cached;
  cached = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("plans")) db.createObjectStore("plans", { keyPath: "id" });
      if (!db.objectStoreNames.contains("entries")) db.createObjectStore("entries", { keyPath: "id" });
      if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return cached;
}

function run<T>(name: StoreName, mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then((db) => new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(name, mode);
    const request = action(transaction.objectStore(name));
    request.onsuccess = () => resolve(request.result as T);
    request.onerror = () => reject(request.error);
  }));
}

export function putRecord<T>(name: StoreName, value: T): Promise<IDBValidKey> {
  return run(name, "readwrite", (store) => store.put(value as unknown as Record<string, unknown>));
}

export function getAllRecords<T>(name: StoreName): Promise<T[]> {
  return run<T[]>(name, "readonly", (store) => store.getAll() as IDBRequest<T[]>);
}

export async function getMeta(key: string, fallback = ""): Promise<string> {
  const row = await run<{ key: string; value: string } | undefined>("meta", "readonly", (store) => store.get(key) as IDBRequest<{ key: string; value: string } | undefined>);
  return row?.value ?? fallback;
}

export async function setMeta(key: string, value: string): Promise<void> {
  await putRecord("meta", { key, value });
}

/** 测试用：清空所有数据。 */
export async function clearAll(): Promise<void> {
  await Promise.all((["plans", "entries", "meta"] as StoreName[]).map((name) => run(name, "readwrite", (store) => store.clear())));
}
