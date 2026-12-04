import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Download, Pause, Play, Plus, Stop, Trash } from "@phosphor-icons/react";
import {
  PRIORITY_LABEL,
  elapsedLabel,
  formatClock,
  formatDuration,
  localDate,
  resolveRange,
  toTimeInput,
  type MobileEntry,
  type MobilePlan,
} from "./model";
import {
  addManualEntry,
  addPlan,
  exportDay,
  finishTimer,
  hasUnexported,
  listEntries,
  listPlans,
  markExported,
  removeEntry,
  removePlan,
  startTimer,
  togglePlan,
  updateEntry,
  updatePlan,
} from "./store";

/** 输入框自动长高，最多 5 行左右，超出内部滚动。 */
function grow(element: HTMLTextAreaElement | null) {
  if (!element) return;
  element.style.height = "auto";
  element.style.height = `${Math.min(element.scrollHeight, 7.5 * 16)}px`;
}
type Editing = { id: string; title: string; start: string; end: string };

export function MobileApp() {
  const [date] = useState(() => localDate());
  const [plans, setPlans] = useState<MobilePlan[]>([]);
  const [entries, setEntries] = useState<MobileEntry[]>([]);
  const [active, setActive] = useState<MobileEntry | null>(null);
  const [tick, setTick] = useState(() => Date.now());
  const [draft, setDraft] = useState({ title: "", start: "", priority: "medium" as MobilePlan["priority"] });
  const [manual, setManual] = useState<{ open: boolean; title: string; start: string; end: string }>({ open: false, title: "", start: "09:00", end: "09:30" });
  const [editing, setEditing] = useState<Editing | null>(null);
  const [editingPlan, setEditingPlan] = useState<{ id: string; title: string; start: string; priority: MobilePlan["priority"] } | null>(null);
  const [pending, setPending] = useState(0);
  const [flash, setFlash] = useState("");

  const refresh = useCallback(async () => {
    const activeNow = await (await import("./store")).activeEntry();
    const [nextPlans, nextEntries, unexported] = await Promise.all([listPlans(date), listEntries(date), hasUnexported(date)]);
    setPlans(nextPlans);
    setEntries(nextEntries);
    setActive(activeNow);
    setPending(unexported.pending);
  }, [date]);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);

  const totals = useMemo(() => entries.reduce((sum, entry) => sum + Number(entry.minutes || 0), 0), [entries]);
  // 晚上 20 点后、且有未导出的改动才提醒
  const showExportHint = new Date().getHours() >= 20 && pending > 0;

  const act = async (work: () => Promise<unknown>, message = "") => {
    await work();
    await refresh();
    if (message) {
      setFlash(message);
      window.setTimeout(() => setFlash(""), 1800);
    }
  };

  const submitPlan = async () => {
    if (!draft.title.trim()) return;
    await act(() => addPlan({ title: draft.title, start_time: draft.start || null, priority: draft.priority }, date));
    setDraft({ title: "", start: "", priority: "medium" });
    const field = document.querySelector<HTMLTextAreaElement>(".m-add textarea");
    if (field) field.style.height = "auto";
  };

  const submitManual = async () => {
    if (!manual.title.trim()) return;
    await act(() => addManualEntry(date, manual), "已记上一段");
    setManual({ open: false, title: "", start: "09:00", end: "09:30" });
  };

  const submitEdit = async () => {
    if (!editing) return;
    await act(() => updateEntry(editing.id, editing), "已更新");
    setEditing(null);
  };

  const doExport = async () => {
    const { filename, json } = await exportDay(date);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    await markExported(new Date().toISOString());
    await refresh();
    setFlash("已导出，存到「木子同步」文件夹即可");
    window.setTimeout(() => setFlash(""), 2600);
  };

  return (
    <div className="m-shell">
      <header className="m-header">
        <div>
          <strong>{date}</strong>
          <span>今天 · {formatDuration(totals)}</span>
        </div>
        <button type="button" className="m-export" onClick={() => void doExport()}>
          <Download size={16} />导出
        </button>
      </header>

      {showExportHint ? (
        <button type="button" className="m-hint" onClick={() => void doExport()}>
          今天还有 {pending} 条没导出 · 点这里导出
        </button>
      ) : null}

      <section className="m-section">
        <h2>今日规划 <small>{plans.length}</small></h2>
        <div className="m-list">
          {plans.map((plan) => {
            const running = active?.source === "plan" && active.ref_id === plan.id;
            return (
              <div className={`m-row ${plan.status === "done" ? "is-done" : ""}`} key={plan.id} role="button" tabIndex={0} onClick={() => setEditingPlan({ id: plan.id, title: plan.title, start: plan.start_time ?? "", priority: plan.priority })}>
                <button
                  type="button"
                  className={`m-check ${plan.status === "done" ? "is-on" : ""}`}
                  aria-label={plan.status === "done" ? "取消完成" : "完成"}
                  onClick={(event) => { event.stopPropagation(); void act(() => togglePlan(plan.id)); }}
                >
                  {plan.status === "done" ? <Check size={12} weight="bold" /> : null}
                </button>
                <div className="m-row-copy">
                  <strong>{plan.title}</strong>
                  <small>{plan.start_time ?? "待安排"} · {PRIORITY_LABEL[plan.priority]}</small>
                </div>
                {running ? (
                  <span className="m-running">计时中</span>
                ) : plan.status === "done" ? null : (
                  <button type="button" className="m-start" aria-label={`开始 ${plan.title}`} onClick={(event) => { event.stopPropagation(); void act(() => startTimer({ title: plan.title, source: "plan", ref_id: plan.id })); }}>
                    <Play size={12} weight="fill" />
                  </button>
                )}

              </div>
            );
          })}
          {!plans.length ? <p className="m-empty">今天还没有规划，下面加一条。</p> : null}
        </div>
        <div className="m-add">
          <textarea rows={1} value={draft.title} placeholder="加一条规划…（可以写长一点，自动折行）" onChange={(event) => setDraft({ ...draft, title: event.target.value })} onInput={(event) => grow(event.currentTarget)} />
          <input type="time" value={draft.start} onChange={(event) => setDraft({ ...draft, start: event.target.value })} />
          <select value={draft.priority} onChange={(event) => setDraft({ ...draft, priority: event.target.value as MobilePlan["priority"] })}>
            <option value="high">高</option>
            <option value="medium">普通</option>
            <option value="low">低</option>
          </select>
          <button type="button" onClick={() => void submitPlan()} aria-label="添加规划"><Plus size={16} /></button>
        </div>
      </section>

      <section className="m-section">
        <h2>今日进度 <small>{entries.length}</small></h2>
        <div className="m-list">
          {entries.map((entry) => (
            <button type="button" className="m-row m-entry" key={entry.id} onClick={() => setEditing({ id: entry.id, title: entry.title, start: toTimeInput(entry.started_at), end: toTimeInput(entry.ended_at) })}>
              <span className="m-time">{formatClock(entry.started_at)}–{formatClock(entry.ended_at)}</span>
              <span className="m-row-copy">
                <strong>{entry.title}</strong>
                <small>{entry.crosses_midnight ? "跨天 · " : ""}{formatDuration(entry.minutes)}</small>
              </span>
            </button>
          ))}
          {!entries.length ? <p className="m-empty">还没有记录，点下面的按钮补一段，或用上面的 ▶ 计时。</p> : null}
        </div>
        <button type="button" className="m-ghost" onClick={() => setManual({ ...manual, open: true, start: "09:00", end: "09:30" })}>
          <Plus size={14} />手动补记
        </button>
      </section>

      {active ? (
        <div className="m-timer">
          <div className="m-timer-copy">
            <small>{active.source === "plan" ? "计划" : "手动"}</small>
            <strong>{active.title}</strong>
          </div>
          <span className="m-timer-clock">{elapsedLabel(active.started_at, tick)}</span>
          <button type="button" aria-label="暂停" onClick={() => void act(() => finishTimer("pause"))}><Pause size={16} weight="fill" /></button>
          <button type="button" aria-label="结束" onClick={() => void act(() => finishTimer("stop"))}><Stop size={16} weight="fill" /></button>
        </div>
      ) : null}

      {flash ? <div className="m-flash">{flash}</div> : null}

      {manual.open ? (
        <div className="m-sheet" role="dialog" aria-modal="true">
          <div className="m-sheet-body">
            <h3>手动补记</h3>
            <label>做了什么<input value={manual.title} placeholder="例如：整理笔记" onChange={(event) => setManual({ ...manual, title: event.target.value })} /></label>
            <div className="m-sheet-row">
              <label>开始<input type="time" value={manual.start} onChange={(event) => setManual({ ...manual, start: event.target.value })} /></label>
              <label>结束<input type="time" value={manual.end} onChange={(event) => setManual({ ...manual, end: event.target.value })} /></label>
            </div>
            <p className="m-sheet-note">时长 {formatDuration(resolveRange(date, manual.start, manual.end).minutes)}</p>
            <div className="m-sheet-actions">
              <button type="button" className="m-ghost" onClick={() => setManual({ ...manual, open: false })}>取消</button>
              <button type="button" className="m-primary" onClick={() => void submitManual()}>保存</button>
            </div>
          </div>
        </div>
      ) : null}

      {editingPlan ? (
        <div className="m-sheet" role="dialog" aria-modal="true">
          <div className="m-sheet-body">
            <h3>编辑规划</h3>
            <label>做什么<textarea rows={1} value={editingPlan.title} onChange={(event) => setEditingPlan({ ...editingPlan, title: event.target.value })} onInput={(event) => grow(event.currentTarget)} /></label>
            <div className="m-sheet-row">
              <label>开始时间<input type="time" value={editingPlan.start} onChange={(event) => setEditingPlan({ ...editingPlan, start: event.target.value })} /></label>
              <label>优先级<select value={editingPlan.priority} onChange={(event) => setEditingPlan({ ...editingPlan, priority: event.target.value as MobilePlan["priority"] })}>
                <option value="high">高</option>
                <option value="medium">普通</option>
                <option value="low">低</option>
              </select></label>
            </div>
            <p className="m-sheet-note">不填开始时间，保存时按当前时刻记</p>
            <div className="m-sheet-actions">
              <button type="button" className="m-danger" onClick={() => { const id = editingPlan.id; setEditingPlan(null); void act(() => removePlan(id), "已删除"); }}><Trash size={14} />删除</button>
              <button type="button" className="m-ghost" onClick={() => setEditingPlan(null)}>取消</button>
              <button type="button" className="m-primary" onClick={() => { const target = editingPlan; setEditingPlan(null); void act(() => updatePlan(target.id, target), "已更新"); }}>保存</button>
            </div>
          </div>
        </div>
      ) : null}

      {editing ? (

        <div className="m-sheet" role="dialog" aria-modal="true">
          <div className="m-sheet-body">
            <h3>编辑这段</h3>
            <label>做了什么<input value={editing.title} onChange={(event) => setEditing({ ...editing, title: event.target.value })} /></label>
            <div className="m-sheet-row">
              <label>开始<input type="time" value={editing.start} onChange={(event) => setEditing({ ...editing, start: event.target.value })} /></label>
              <label>结束<input type="time" value={editing.end} onChange={(event) => setEditing({ ...editing, end: event.target.value })} /></label>
            </div>
            <p className="m-sheet-note">时长 {formatDuration(resolveRange(date, editing.start, editing.end).minutes)}</p>
            <div className="m-sheet-actions">
              <button type="button" className="m-danger" onClick={() => { const id = editing.id; setEditing(null); void act(() => removeEntry(id), "已删除"); }}><Trash size={14} />删除</button>
              <button type="button" className="m-ghost" onClick={() => setEditing(null)}>取消</button>
              <button type="button" className="m-primary" onClick={() => void submitEdit()}>保存</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
