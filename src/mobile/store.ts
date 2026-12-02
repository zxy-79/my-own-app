import { getAllRecords, getMeta, putRecord, setMeta } from "./db";
import { clockNow, localDate, newId, resolveRange, type MobileEntry, type MobilePlan } from "./model";

const stamp = () => new Date().toISOString();
const rank = (priority: string) => (priority === "high" ? 0 : priority === "low" ? 2 : 1);

export async function listPlans(date: string): Promise<MobilePlan[]> {
  const all = await getAllRecords<MobilePlan>("plans");
  return all
    .filter((plan) => plan.plan_date === date && !plan.deleted)
    .sort((a, b) => {
      if ((a.status === "done") !== (b.status === "done")) return a.status === "done" ? 1 : -1;
      if (a.status === "done") return String(a.completed_at ?? "").localeCompare(String(b.completed_at ?? ""));
      const priority = rank(a.priority) - rank(b.priority);
      if (priority !== 0) return priority;
      return (a.start_time ?? clockNow()).localeCompare(b.start_time ?? clockNow());
    });
}

export async function addPlan(input: { title: string; start_time?: string | null; priority?: MobilePlan["priority"] }, date: string): Promise<MobilePlan> {
  const now = stamp();
  const plan: MobilePlan = {
    id: newId(),
    title: input.title.trim(),
    plan_date: date,
    start_time: input.start_time || clockNow(),
    priority: input.priority ?? "medium",
    status: "todo",
    completed_at: null,
    created_at: now,
    updated_at: now,
    deleted: 0,
  };
  await putRecord("plans", plan);
  return plan;
}

export async function updatePlan(id: string, input: { title: string; start?: string | null; priority: MobilePlan["priority"] }): Promise<void> {
  const all = await getAllRecords<MobilePlan>("plans");
  const plan = all.find((item) => item.id === id);
  if (!plan) return;
  await putRecord("plans", {
    ...plan,
    title: input.title.trim() || plan.title,
    start_time: input.start || clockNow(),
    priority: input.priority,
    updated_at: stamp(),
  });
}
export async function togglePlan(id: string): Promise<void> {
  const all = await getAllRecords<MobilePlan>("plans");
  const plan = all.find((item) => item.id === id);
  if (!plan) return;
  const done = plan.status === "done";
  await putRecord("plans", {
    ...plan,
    status: done ? "todo" : "done",
    completed_at: done ? null : stamp(),
    updated_at: stamp(),
  });
}

export async function removePlan(id: string): Promise<void> {
  const all = await getAllRecords<MobilePlan>("plans");
  const plan = all.find((item) => item.id === id);
  if (!plan) return;
  await putRecord("plans", { ...plan, deleted: 1, updated_at: stamp() });
}

export async function listEntries(date: string): Promise<MobileEntry[]> {
  const all = await getAllRecords<MobileEntry>("entries");
  return all
    .filter((entry) => entry.entry_date === date && !entry.deleted)
    .sort((a, b) => a.started_at.localeCompare(b.started_at));
}

export async function activeEntry(): Promise<MobileEntry | null> {
  const all = await getAllRecords<MobileEntry>("entries");
  return all.find((entry) => !entry.deleted && !entry.ended_at) ?? null;
}

function endEntry(entry: MobileEntry, endedAt = new Date()): MobileEntry {
  const minutes = Math.max(1, Math.round((endedAt.getTime() - new Date(entry.started_at).getTime()) / 60_000));
  return {
    ...entry,
    ended_at: endedAt.toISOString(),
    minutes,
    crosses_midnight: localDate(endedAt) !== entry.entry_date ? 1 : 0,
    updated_at: stamp(),
  };
}

export async function startTimer(target: { title: string; source?: MobileEntry["source"]; ref_id?: string | null }): Promise<MobileEntry> {
  const now = stamp();
  const entry: MobileEntry = {
    id: newId(),
    entry_date: localDate(),
    title: target.title,
    source: target.source ?? "manual",
    ref_id: target.ref_id ?? null,
    started_at: now,
    ended_at: null,
    minutes: null,
    crosses_midnight: 0,
    notes: "",
    created_at: now,
    updated_at: now,
    deleted: 0,
  };
  await putRecord("entries", entry);
  if (entry.source === "plan" && entry.ref_id) {
    const plans = await getAllRecords<MobilePlan>("plans");
    const plan = plans.find((item) => item.id === entry.ref_id);
    if (plan && plan.status !== "done") await putRecord("plans", { ...plan, status: "doing", updated_at: stamp() });
  }
  return entry;
}

export async function finishTimer(mode: "pause" | "stop"): Promise<void> {
  const active = await activeEntry();
  if (!active) return;
  await putRecord("entries", endEntry(active));
  if (active.source === "plan" && active.ref_id) {
    const plans = await getAllRecords<MobilePlan>("plans");
    const plan = plans.find((item) => item.id === active.ref_id);
    if (!plan) return;
    await putRecord("plans", mode === "stop"
      ? { ...plan, status: "done", completed_at: stamp(), updated_at: stamp() }
      : { ...plan, status: "todo", updated_at: stamp() });
  }
}

export async function addManualEntry(date: string, input: { title: string; start: string; end: string }): Promise<MobileEntry> {
  const range = resolveRange(date, input.start, input.end);
  const now = stamp();
  const entry: MobileEntry = {
    id: newId(),
    entry_date: date,
    title: input.title.trim(),
    source: "manual",
    ref_id: null,
    started_at: range.startedAt.toISOString(),
    ended_at: range.endedAt.toISOString(),
    minutes: range.minutes,
    crosses_midnight: range.crossesMidnight ? 1 : 0,
    notes: "",
    created_at: now,
    updated_at: now,
    deleted: 0,
  };
  await putRecord("entries", entry);
  return entry;
}

export async function updateEntry(id: string, input: { title: string; start: string; end: string }): Promise<void> {
  const all = await getAllRecords<MobileEntry>("entries");
  const entry = all.find((item) => item.id === id);
  if (!entry) return;
  const range = resolveRange(entry.entry_date, input.start, input.end);
  await putRecord("entries", {
    ...entry,
    title: input.title.trim() || entry.title,
    started_at: range.startedAt.toISOString(),
    ended_at: range.endedAt.toISOString(),
    minutes: range.minutes,
    crosses_midnight: range.crossesMidnight ? 1 : 0,
    updated_at: stamp(),
  });
}

export async function removeEntry(id: string): Promise<void> {
  const all = await getAllRecords<MobileEntry>("entries");
  const entry = all.find((item) => item.id === id);
  if (!entry) return;
  await putRecord("entries", { ...entry, deleted: 1, updated_at: stamp() });
}

/** 当天是否有比上次导出更新的改动（用于晚间提醒）。 */
export async function hasUnexported(date: string): Promise<{ pending: number; lastExportedAt: string }> {
  const [plans, entries, lastExportedAt] = await Promise.all([
    getAllRecords<MobilePlan>("plans"),
    getAllRecords<MobileEntry>("entries"),
    getMeta("lastExportedAt", ""),
  ]);
  const scoped = [
    ...plans.filter((plan) => plan.plan_date === date),
    ...entries.filter((entry) => entry.entry_date === date),
  ];
  const pending = scoped.filter((row) => (row.updated_at ?? "") > lastExportedAt).length;
  return { pending, lastExportedAt };
}

export async function exportDay(date: string): Promise<{ filename: string; json: string }> {
  const [plans, entries] = await Promise.all([getAllRecords<MobilePlan>("plans"), getAllRecords<MobileEntry>("entries")]);
  const payload = {
    version: 1,
    date,
    exportedAt: new Date().toISOString(),
    plans: plans.filter((plan) => plan.plan_date === date),
    entries: entries.filter((entry) => entry.entry_date === date),
  };
  const json = JSON.stringify(payload, null, 2);
  return { filename: `muzi-${date}.json`, json };
}

export async function markExported(exportedAt: string): Promise<void> {
  await setMeta("lastExportedAt", exportedAt);
}

export async function lastExportedAt(): Promise<string> {
  return getMeta("lastExportedAt", "");
}
