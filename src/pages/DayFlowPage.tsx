import { useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, CalendarBlank, Check, DotsThree, Package, Pause, PencilSimple, Play, Plus, Trash } from "@phosphor-icons/react";
import { api } from "../api";
import { useWorkspace } from "../WorkspaceContext";
import { addDays, classNames, formatDate, formatDuration, localDate } from "../utils";
import { Button, ConfirmDialog, EmptyState, EntityForm, Modal, PageHeader, Section, type FieldDefinition } from "../components/ui";
import { ModuleArtwork } from "../components/ModuleArtwork";
import { useTimer, type TimerTarget } from "../components/TimerLayer";
import { beginWorkoutFromTemplate, isoWeekday } from "../workout";

const sourceLabels: Record<string, string> = { fitness: "健身", study: "学习", entertainment: "游戏", plan: "计划", manual: "手动" };

const planFields: FieldDefinition[] = [
  { name: "title", label: "事项名称", type: "textarea", required: true, placeholder: "例如：整理咨询记录（可以写长一点，自动折行）" },
  { name: "plan_date", label: "日期", type: "date", required: true },
  { name: "start_time", label: "开始时间", type: "time" },
  { name: "priority", label: "优先级", type: "select", required: true, options: [{ value: "low", label: "低" }, { value: "medium", label: "普通" }, { value: "high", label: "高" }] },
];

type PlanRow = {
  key: string;
  module: string;
  title: string;
  detail: string;
  done: boolean;
  canComplete: boolean;
  time: string | null;
  doneAt: string | null;
  priority: string;
  onComplete?: () => void;
  onStart?: () => void;
  target?: TimerTarget;
};

export function DayFlowPage() {
  const { data, run } = useWorkspace();
  const { start } = useTimer();
  const [selectedDate, setSelectedDate] = useState(localDate());
  const [manualOpen, setManualOpen] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [draft, setDraft] = useState({ start: "09:00", end: "09:30", title: "" });
  const [entryMenu, setEntryMenu] = useState<string | null>(null);
  const [editingEntry, setEditingEntry] = useState<Record<string, any> | null>(null);
  const [entryDraft, setEntryDraft] = useState({ title: "", start: "09:00", end: "09:30" });
  const [deleting, setDeleting] = useState<Record<string, any> | null>(null);
  const [packed, setPacked] = useState(false);
  const [summary, setSummary] = useState<{ open: boolean; loading: boolean; data: any }>({ open: false, loading: false, data: null });

  const active = data.timeEntries.find((entry) => !entry.ended_at) ?? null;
  const today = localDate();
  const isToday = selectedDate === today;

  const entries = useMemo(
    () => data.timeEntries
      .filter((entry) => entry.entry_date === selectedDate && entry.ended_at)
      .sort((a, b) => String(a.started_at).localeCompare(String(b.started_at))),
    [data.timeEntries, selectedDate],
  );
  const totalMinutes = entries.reduce((sum, entry) => sum + Number(entry.minutes || 0), 0);

  // 「删除」只是把这一行从当天的今日规划里藏起来，原始数据不动，随时可以恢复。
  const hides: Record<string, string[]> = useMemo(() => data.settings.dayPlanHides ?? {}, [data.settings.dayPlanHides]);
  const hiddenKeys = useMemo(() => new Set(hides[selectedDate] ?? []), [hides, selectedDate]);
  const hideRow = (key: string) => run(() => api.saveSettings({
    dayPlanHides: { ...hides, [selectedDate]: [...(hides[selectedDate] ?? []), key] },
  }));
  const restoreHidden = () => run(() => api.saveSettings({ dayPlanHides: { ...hides, [selectedDate]: [] } }));

  const plans: PlanRow[] = useMemo(() => {
    const rows: PlanRow[] = [];
    for (const item of data.planItems.filter((value) => value.plan_date === selectedDate)) {
      const done = item.status === "done";
      rows.push({
        key: `plan-${item.id}`,
        priority: item.priority ?? "medium",
        module: "今日计划",
        title: item.display_title || item.title,
        detail: item.start_time ? `${item.start_time} 开始` : "待安排",
        done,
        canComplete: true,
        time: item.start_time || null,
        doneAt: item.completed_at ?? null,
        onComplete: () => void run(() => (done ? api.reopenPlan(item.id) : api.completePlan(item.id))),
        target: { title: item.title, source: "plan", ref_type: "plan_item", ref_id: item.id },
      });
    }
    for (const workout of data.workouts.filter((value) => value.workout_date === selectedDate)) {
      const done = workout.status === "completed";
      rows.push({
        key: `fitness-${workout.id}`,
        priority: "medium",
        module: "健身",
        title: workout.name,
        detail: done ? "已完成" : workout.status === "in_progress" ? "进行中" : "已安排",
        done,
        canComplete: true,
        time: null,
        doneAt: workout.completed_at ?? null,
        onComplete: () => void run(() => api.update("workouts", workout.id, done
          ? { status: "planned", completed_at: null }
          : { status: "completed", completed_at: new Date().toISOString() })),
        target: { title: workout.name, source: "fitness", ref_type: "workout", ref_id: workout.id },
      });
    }
    for (const log of data.studyLogs.filter((value) => value.log_date === selectedDate)) {
      rows.push({
        key: `study-${log.id}`,
        priority: "medium",
        module: "学习",
        title: `学习 · ${log.subject}`,
        detail: log.minutes ? `已学 ${formatDuration(log.minutes)}` : "还没有记时长",
        done: false,
        canComplete: false,
        time: null,
        doneAt: null,
        target: { title: `学习 · ${log.subject}`, source: "study", ref_type: "study_log", ref_id: log.id },
      });
    }
    if (isToday) {
      for (const game of data.entertainmentItems.filter((value) => ["wishlist", "playing", "paused"].includes(value.status))) {
        rows.push({
          key: `game-${game.id}`,
          priority: "medium",
          module: "游戏娱乐",
          title: game.name,
          detail: game.status === "wishlist" ? "想玩（还没开始）" : game.status === "paused" ? "暂停中" : "进行中",
          done: false,
          canComplete: true,
          time: null,
          doneAt: null,
          onComplete: () => void run(() => api.update("entertainmentItems", game.id, { status: "completed", completed_date: localDate() })),
          target: { title: game.name, source: "entertainment", ref_type: "entertainment_item", ref_id: game.id },
        });
      }
    }
    // 训练模板按「计划星期」匹配当天，已经排过同名模板训练的不再重复列出。
    const weekday = isoWeekday(selectedDate);
    for (const template of data.workoutTemplates.filter((value) => Number(value.weekday) === weekday)) {
      const scheduled = data.workouts.some((workout) => workout.workout_date === selectedDate && workout.template_id === template.id);
      if (scheduled) continue;
      rows.push({
        key: `template-${template.id}`,
        priority: "medium",
        module: "健身 · 计划",
        title: template.name,
        detail: template.body_part ? `按模板安排 · ${template.body_part}` : "按模板安排",
        done: false,
        canComplete: false,
        time: null,
        doneAt: null,
        onStart: async () => {
          const workout = await beginWorkoutFromTemplate(template, data, run);
          start({ title: template.name, source: "fitness", ref_type: "workout", ref_id: workout.id });
        },
      });
    }
    const nowClock = clockNow();
    return rows
      .filter((row) => !hiddenKeys.has(row.key))
      .sort((a, b) => {
        // 已完成的整组排到末尾，组内按完成时间从早到晚。
        if (a.done !== b.done) return a.done ? 1 : -1;
        if (a.done) return String(a.doneAt ?? "").localeCompare(String(b.doneAt ?? ""));
        // 未完成：先看优先级（高 > 普通 > 低），同级再按开始时间，没填时间的按当前时刻。
        const rank = (value: string) => (value === "high" ? 0 : value === "low" ? 2 : 1);
        if (rank(a.priority) !== rank(b.priority)) return rank(a.priority) - rank(b.priority);
        const left = a.time ?? nowClock;
        const right = b.time ?? nowClock;
        return left === right ? 0 : left.localeCompare(right);
      });
  }, [data, selectedDate, isToday, hiddenKeys, run, start]);

  const completedPlans = plans.filter((row) => row.done).length;
  const hiddenCount = hiddenKeys.size;

  const recentDays = useMemo(() => Array.from({ length: 30 }, (_, index) => {
    const date = addDays(today, -index);
    const dayEntries = data.timeEntries.filter((entry) => entry.entry_date === date && entry.ended_at);
    const dayPlans = data.planItems.filter((item) => item.plan_date === date);
    return {
      date,
      segments: dayEntries.length,
      minutes: dayEntries.reduce((sum, entry) => sum + Number(entry.minutes || 0), 0),
      planned: dayPlans.length,
      completed: dayPlans.filter((item) => item.status === "done").length,
      packed: data.daySummaries.some((item) => item.summary_date === date),
    };
  }).filter((day) => day.segments > 0 || day.planned > 0 || day.packed), [data.timeEntries, data.planItems, data.daySummaries, today]);

  const openSummary = async () => {
    setSummary({ open: true, loading: true, data: null });
    try {
      const data = await api.getDaySummary(selectedDate);
      setSummary({ open: true, loading: false, data });
    } catch {
      setSummary({ open: true, loading: false, data: null });
    }
  };
  const addManualEntry = async () => {
    const title = draft.title.trim();
    if (!title) return;
    const range = resolveRange(selectedDate, draft.start, draft.end);
    await run(() => api.create("timeEntries", {
      entry_date: selectedDate,
      title,
      source: "manual",
      started_at: range.startedAt.toISOString(),
      ended_at: range.endedAt.toISOString(),
      minutes: range.minutes,
      crosses_midnight: range.crossesMidnight ? 1 : 0,
    }));
    setDraft({ start: "09:00", end: "09:30", title: "" });
    setManualOpen(false);
  };

  const openEntryEditor = (entry: Record<string, any>) => {
    setEntryMenu(null);
    setEditingEntry(entry);
    setEntryDraft({ title: entry.title ?? "", start: toTimeInput(entry.started_at), end: toTimeInput(entry.ended_at) });
  };

  const saveEntry = async () => {
    if (!editingEntry) return;
    const range = resolveRange(editingEntry.entry_date, entryDraft.start, entryDraft.end);
    const title = entryDraft.title.trim() || editingEntry.title;
    await run(() => api.update("timeEntries", editingEntry.id, {
      title,
      started_at: range.startedAt.toISOString(),
      ended_at: range.endedAt.toISOString(),
      minutes: range.minutes,
      crosses_midnight: range.crossesMidnight ? 1 : 0,
    }));
    setEditingEntry(null);
  };

  return (
    <div>
      <PageHeader
        icon={<ModuleArtwork module="dayflow" />}
        eyebrow="一天一屏"
        title="今日进程"
        description="左边记实际做了什么，右边是从各模块汇总来的今日规划，点行尾开始计时。"
        actions={<Button onClick={() => setManualOpen(true)}><Plus size={17} />手动补记</Button>}
      />

      <div className="dayflow-toolbar">
        <div className="dayflow-datenav">
          <button type="button" title="前一天" onClick={() => { setSelectedDate(addDays(selectedDate, -1)); setPacked(false); }}><ArrowLeft size={16} /></button>
          <strong>{formatDate(selectedDate)}</strong>
          <button type="button" title="后一天" onClick={() => { setSelectedDate(addDays(selectedDate, 1)); setPacked(false); }}><ArrowRight size={16} /></button>
          {!isToday ? <button type="button" className="dayflow-today" onClick={() => { setSelectedDate(today); setPacked(false); }}>回到今天</button> : null}
        </div>
        <div className="dayflow-stats">
          <span>进度 <strong>{entries.length}</strong> 段</span>
          <span>合计 <strong>{formatDuration(totalMinutes)}</strong></span>
          <span>规划 <strong>{plans.length}</strong> 条 · 完成 <strong>{completedPlans}</strong></span>
        </div>
      </div>

      <div className="dayflow-grid">
        <Section title="今日进度" description="今天实际做了什么，计时结束后自动落在下面">
          <div className="dayflow-scroll">
            {entries.length ? (
            <div className="dayflow-list">
              {entries.map((entry) => (
                <article className={classNames("dayflow-entry", entryMenu === entry.id && "is-menu-open")} key={entry.id}>
                  <span className="dayflow-time">{clock(entry.started_at)}–{clock(entry.ended_at)}</span>
                  <div className="dayflow-entry-copy">
                    <strong>{entry.title}</strong>
                    <small>
                      {sourceLabels[entry.source] ?? "手动"}
                      {entry.crosses_midnight ? " · 跨天" : ""}
                      {entry.notes ? ` · ${entry.notes}` : ""}
                    </small>
                  </div>
                  <span className="dayflow-duration">{formatDuration(entry.minutes)}</span>
                  <div className="dayflow-entry-actions">
                    <button
                      type="button"
                      className="dayflow-entry-menu-btn"
                      title="更多操作"
                      aria-haspopup="menu"
                      aria-expanded={entryMenu === entry.id}
                      aria-label={`${entry.title} 的更多操作`}
                      onClick={() => setEntryMenu(entryMenu === entry.id ? null : entry.id)}
                    >
                      <DotsThree size={16} weight="bold" />
                    </button>
                    {entryMenu === entry.id ? (
                      <div className="dayflow-entry-menu" role="menu">
                        <button type="button" role="menuitem" onClick={() => openEntryEditor(entry)}><PencilSimple size={14} />编辑</button>
                        <button type="button" role="menuitem" className="danger" onClick={() => { setEntryMenu(null); setDeleting(entry); }}><Trash size={14} />删除</button>
                      </div>
                    ) : null}
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <EmptyState title="这一天还没有进度" description="点右边的开始键计时，或者手动补记一段时间。" action={<Button variant="secondary" onClick={() => setManualOpen(true)}>手动补记</Button>} />
          )}
          </div>
          <button type="button" className="dayflow-add" onClick={() => setManualOpen(true)}><Plus size={14} />手动补记一段时间</button>
        </Section>

        <Section
          title="今日规划"
          description="来自各模块的今日安排，点行尾开始计时"
          action={<Button variant="secondary" size="sm" onClick={() => setPlanOpen(true)}><Plus size={14} />添加规划</Button>}
        >
          <div className="dayflow-scroll">
          {plans.length ? (
            <div className="dayflow-list">
              {plans.map((row) => {
                const running = Boolean(active && row.target && active.ref_id === row.target.ref_id && active.source === row.target.source);
                return (
                  <div className={classNames("dayflow-plan", row.done && "is-done", running && "is-running")} key={row.key}>
                    {row.canComplete ? (
                      <span className="dayflow-reveal dayflow-reveal-left">
                        <button
                          type="button"
                          className={classNames("dayflow-complete", row.done && "is-done")}
                          title={row.done ? `取消完成 ${row.title}` : `完成 ${row.title}`}
                          aria-label={row.done ? `取消完成 ${row.title}` : `完成 ${row.title}`}
                          aria-pressed={row.done}
                          onClick={row.onComplete}
                        >
                          {row.done ? <Check size={11} weight="bold" /> : null}
                        </button>
                      </span>
                    ) : null}
                    <div className="dayflow-plan-copy">
                      <strong>{row.title}</strong>
                      <small>{row.module} · {row.detail}</small>
                    </div>
                    {running ? (
                      <span className="dayflow-running"><Pause size={12} weight="fill" />计时中</span>
                    ) : row.done ? (
                      <span className="dayflow-done-mark">已完成</span>
                    ) : (
                      <button
                        type="button"
                        className="dayflow-start"
                        title={`开始 ${row.title}`}
                        aria-label={`开始 ${row.title}`}
                        onClick={() => (row.onStart ? void row.onStart() : row.target && start(row.target))}
                      >
                        <Play size={12} weight="fill" />
                      </button>
                    )}
                    <span className="dayflow-reveal dayflow-reveal-right">
                      <button
                        type="button"
                        className="dayflow-remove"
                        title={`从今日规划里隐藏 ${row.title}`}
                        aria-label={`从今日规划里隐藏 ${row.title}`}
                        onClick={() => void hideRow(row.key)}
                      >
                        <Trash size={13} />
                      </button>
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <EmptyState title="这一天还没有规划" description="点右上角添加一条，或去今日计划里安排。" action={<Button variant="secondary" onClick={() => setPlanOpen(true)}>添加规划</Button>} />
          )}
          </div>
          {hiddenCount ? (
            <button type="button" className="dayflow-restore" onClick={() => void restoreHidden()}>已隐藏 {hiddenCount} 条 · 恢复</button>
          ) : null}
        </Section>
      </div>

      <Section
        title="这一天的小结"
        description="把当天的进度和规划存成一份小结，方便以后回看"
        action={<div className="dayflow-summary-actions"><Button variant="ghost" onClick={() => void openSummary()}>查看小结</Button><Button variant="secondary" onClick={async () => { await run(() => api.saveDaySummary(selectedDate)); setPacked(true); }}><Package size={16} />打包成这一天</Button></div>}
      >
        {packed ? <p className="quiet-line">已保存这一天的小结。</p> : null}
        {recentDays.length ? <div className="dayflow-recent" role="list">
          {recentDays.map((day) => (
            <button
              key={day.date}
              type="button"
              role="listitem"
              className={classNames("dayflow-day", day.date === selectedDate && "active")}
              onClick={() => { setSelectedDate(day.date); setPacked(false); }}
            >
              <span className="dayflow-day-date">{day.date === today ? "今天" : day.date.slice(5)}</span>
              <span className="dayflow-day-bars" aria-hidden="true"><i style={{ width: `${Math.min(100, (day.minutes / 180) * 100)}%` }} /></span>
              <small>{day.segments} 段 · {formatDuration(day.minutes)}{day.packed ? " · 已打包" : ""}</small>
            </button>
          ))}
        </div> : <p className="quiet-line">最近 30 天还没有留下进度或规划。</p>}
      </Section>

      <Modal open={manualOpen} title="手动补记一段时间" description={`记录在 ${formatDate(selectedDate)} 的进度`} onClose={() => setManualOpen(false)}>
        <div className="dayflow-manual">
          <label className="dayflow-manual-title"><span>做了什么</span><input value={draft.title} placeholder="例如：整理笔记" onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label>
          <label><span>开始</span><input type="time" value={draft.start} onChange={(event) => setDraft({ ...draft, start: event.target.value })} /></label>
          <label><span>结束</span><input type="time" value={draft.end} onChange={(event) => setDraft({ ...draft, end: event.target.value })} /></label>
          <footer className="modal-actions">
            <Button variant="ghost" onClick={() => setManualOpen(false)}>取消</Button>
            <Button onClick={() => void addManualEntry()}><CalendarBlank size={16} />保存这段</Button>
          </footer>
        </div>
      </Modal>

      <Modal
        open={Boolean(editingEntry)}
        title="编辑这段进度"
        description={editingEntry ? `${formatDate(editingEntry.entry_date)} · 只改这条记录，不影响来源模块` : ""}
        onClose={() => setEditingEntry(null)}
      >
        <div className="dayflow-manual">
          <label className="dayflow-manual-title"><span>做了什么</span><input value={entryDraft.title} placeholder="例如：整理笔记" onChange={(event) => setEntryDraft({ ...entryDraft, title: event.target.value })} /></label>
          <label><span>开始</span><input type="time" value={entryDraft.start} onChange={(event) => setEntryDraft({ ...entryDraft, start: event.target.value })} /></label>
          <label><span>结束</span><input type="time" value={entryDraft.end} onChange={(event) => setEntryDraft({ ...entryDraft, end: event.target.value })} /></label>
          <p className="dayflow-manual-duration">时长 {formatDuration(rangeMinutes(entryDraft.start, entryDraft.end))}{isCrossDay(entryDraft.start, entryDraft.end) ? " · 跨天" : ""}</p>
          <footer className="modal-actions">
            <Button variant="ghost" onClick={() => setEditingEntry(null)}>取消</Button>
            <Button onClick={() => void saveEntry().catch(() => undefined)}>保存</Button>
          </footer>
        </div>
      </Modal>

      <Modal open={planOpen} title="添加规划" description="会写进这一天的今日计划，两边看到的是同一份数据。" onClose={() => setPlanOpen(false)}>
        <EntityForm
          fields={planFields}
          initial={{ plan_date: selectedDate, priority: "medium" }}
          onCancel={() => setPlanOpen(false)}
          onSubmit={async (values) => {
            // 只有「添加规划」这个入口会在没填时间时补上当前时刻。
            await run(() => api.create("planItems", { ...values, start_time: values.start_time || clockNow() }));
            setPlanOpen(false);
          }}
        />
      </Modal>
      <Modal
        open={summary.open}
        title={`${selectedDate} 小结`}
        description="按开始时间排好的当天时间线；时间有重叠的段会标出来，汇总里另算一份「实际覆盖」。"
        onClose={() => setSummary({ open: false, loading: false, data: null })}
      >
        {summary.loading ? <p className="quiet-line">正在整理…</p> : null}
        {!summary.loading && !summary.data ? <p className="quiet-line">这一天还没有内容。</p> : null}
        {summary.data ? <DaySummaryView raw={summary.data} date={selectedDate} onClose={() => setSummary({ open: false, loading: false, data: null })} /> : null}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="把这段进度移到回收站？"
        description="只会删掉这一段时间记录，不影响来源模块的数据。"
        confirmLabel="移到回收站"
        danger
        onConfirm={async () => {
          if (!deleting) return;
          const target = deleting;
          setDeleting(null);
          await run(() => api.remove("timeEntries", target.id));
        }}
        onClose={() => setDeleting(null)}
      />
    </div>
  );
}

function clock(value?: string | null): string {
  if (!value) return "--:--";
  return new Date(value).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
}

function clockNow(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

/** ISO 时间 → <input type="time"> 需要的 HH:mm。 */
function toTimeInput(value?: string | null): string {
  if (!value) return "09:00";
  const date = new Date(value);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function isCrossDay(start: string, end: string): boolean {
  return end <= start;
}

/** 按当天日期把 HH:mm 折成起止时刻；结束不晚于开始就算跨到第二天。 */
function resolveRange(date: string, start: string, end: string) {
  const startedAt = new Date(`${date}T${start}:00`);
  let endedAt = new Date(`${date}T${end}:00`);
  const crossesMidnight = endedAt <= startedAt;
  if (crossesMidnight) endedAt = new Date(endedAt.getTime() + 24 * 60 * 60 * 1000);
  const minutes = Math.max(1, Math.round((endedAt.getTime() - startedAt.getTime()) / 60_000));
  return { startedAt, endedAt, minutes, crossesMidnight };
}

function rangeMinutes(start: string, end: string): number {
  const s = new Date(`2000-01-01T${start}:00`);
  let e = new Date(`2000-01-01T${end}:00`);
  if (e <= s) e = new Date(e.getTime() + 24 * 60 * 60 * 1000);
  return Math.max(1, Math.round((e.getTime() - s.getTime()) / 60_000));
}

type SummaryPayload = {
  date?: string;
  segments?: Array<{ title: string; source?: string; started_at: string; ended_at?: string | null; minutes?: number | null }>;
  plans?: Array<{ title: string; status?: string; start_time?: string | null }>;
};

/** 一天小结的呈现：汇总 + 时间线（重叠标记）+ 计划完成情况 + 复制成文字。 */
function DaySummaryView({ raw, date, onClose }: { raw: any; date: string; onClose: () => void }) {
  const payload = useMemo<SummaryPayload>(() => {
    try {
      return JSON.parse(String(raw.payload ?? "{}")) as SummaryPayload;
    } catch {
      return { date, segments: [], plans: [] };
    }
  }, [raw.payload, date]);

  const rows = useMemo(() => {
    const list = [...(payload.segments ?? [])]
      .filter((segment) => Boolean(segment.started_at))
      .sort((a, b) => a.started_at.localeCompare(b.started_at));
    const result: Array<{ title: string; minutes?: number | null; start: number; end: number; overlap: boolean }> = [];
    let maxEnd = 0;
    for (const segment of list) {
      const start = new Date(segment.started_at).getTime();
      const end = segment.ended_at ? new Date(segment.ended_at).getTime() : start;
      result.push({ title: segment.title, minutes: segment.minutes, start, end, overlap: start < maxEnd });
      maxEnd = Math.max(maxEnd, end);
    }
    return result;
  }, [payload.segments]);

  // 实际覆盖时长：把重叠的时间合并后累加，避免同一段时间被算两遍
  const covered = useMemo(() => {
    let total = 0;
    let cursor = 0;
    for (const row of rows) {
      const start = Math.max(row.start, cursor);
      if (row.end > start) total += row.end - start;
      cursor = Math.max(cursor, row.end);
    }
    return Math.round(total / 60_000);
  }, [rows]);

  const totalMinutes = Number(raw.minutes ?? rows.reduce((sum, row) => sum + Number(row.minutes || 0), 0));
  const plans = payload.plans ?? [];
  const completed = plans.filter((plan) => plan.status === "done").length;

  const asText = () => {
    const lines = [`${date}  总计 ${formatDuration(totalMinutes)}（实际覆盖 ${formatDuration(covered)}）  计划 ${completed}/${plans.length} 完成`, ""];
    for (const row of rows) {
      lines.push(`${clock(new Date(row.start).toISOString())}–${clock(row.end ? new Date(row.end).toISOString() : null)}  ${row.title}  (${row.minutes ?? 0} 分钟)${row.overlap ? "  [与上一段重叠]" : ""}`);
    }
    if (plans.length) {
      lines.push("", "计划：");
      for (const plan of plans) lines.push(` ${plan.status === "done" ? "✓" : "○"} ${plan.start_time ?? "--:--"} ${plan.title}`);
    }
    return lines.join("\n");
  };

  const copy = async () => {
    const text = asText();
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
  };

  return (
    <>
      <div className="summary-stats">
        <div><strong>{compactMinutes(totalMinutes)}</strong><small>记录时长（时:分）</small></div>
        <div><strong>{compactMinutes(covered)}</strong><small>实际覆盖</small></div>
        <div><strong>{rows.length}</strong><small>段</small></div>
        <div><strong>{completed}/{plans.length}</strong><small>计划完成</small></div>
      </div>

      {rows.length ? (
        <div className="summary-timeline">
          {rows.map((row, index) => (
            <div className={classNames("summary-row", row.overlap && "is-overlap")} key={`${row.start}-${index}`}>
              <span className="summary-time">{clock(new Date(row.start).toISOString())}–{clock(row.end ? new Date(row.end).toISOString() : null)}</span>
              <span className="summary-copy"><strong>{row.title}</strong><small>{formatDuration(row.minutes ?? 0)}{row.overlap ? " · 与上一段重叠" : ""}</small></span>
            </div>
          ))}
        </div>
      ) : <p className="quiet-line">这一天没有留下时间记录。</p>}

      {plans.length ? (
        <div className="summary-plans">
          <h3>计划</h3>
          {plans.map((plan, index) => (
            <div className={classNames("summary-plan", plan.status === "done" && "is-done")} key={`${plan.title}-${index}`}>
              <span>{plan.status === "done" ? "✓" : "○"}</span>
              <span className="summary-plan-time">{plan.start_time ?? "--:--"}</span>
              <span>{plan.title}</span>
            </div>
          ))}
        </div>
      ) : null}

      <footer className="modal-actions">
        <Button variant="ghost" onClick={() => void copy()}>复制成文字</Button>
        <Button onClick={onClose}>关闭</Button>
      </footer>
    </>
  );
}
function compactMinutes(minutes: number): string {
  const value = Math.max(0, Math.round(minutes));
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, "0")}`;
}