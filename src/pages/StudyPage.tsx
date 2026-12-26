import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Bar, ComposedChart, CartesianGrid, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { BookOpen, CalendarPlus, CheckCircle, Clock, Lightning, Pause, Play, Plus, Trash, X } from "@phosphor-icons/react";
import { api } from "../api";
import { useWorkspace } from "../WorkspaceContext";
import { addDays, classNames, formatDuration, localDate } from "../utils";
import { Button, ConfirmDialog, EmptyState, EntityForm, Modal, PageHeader, Section, type FieldDefinition } from "../components/ui";
import { ModuleArtwork } from "../components/ModuleArtwork";
import { useTimer } from "../components/TimerLayer";

const MASTERY = [
  { value: "need", label: "需要掌握", tone: "warning" },
  { value: "know", label: "大致了解", tone: "neutral" },
  { value: "none", label: "未掌握", tone: "danger" },
  { value: "master", label: "掌握", tone: "success" },
] as const;

function masteryMeta(value: string) {
  return MASTERY.find((item) => item.value === value) ?? MASTERY[0];
}

const logFields: FieldDefinition[] = [
  { name: "subject", label: "学习科目", required: true, placeholder: "例如：数据结构 / 英语 / 产品设计" },
  { name: "log_date", label: "日期", type: "date", required: true },
  { name: "minutes", label: "学习时长（分钟）", type: "number", placeholder: "例如：60" },
  { name: "summary", label: "大致内容", type: "textarea", placeholder: "今天学了什么、看懂到哪一步" },
];

function InlineText({ value, placeholder, rows = 3, onCommit, className }: {
  value: string;
  placeholder: string;
  rows?: number;
  onCommit: (next: string) => Promise<unknown> | void;
  className?: string;
}) {
  const [draft, setDraft] = useState(value ?? "");
  useEffect(() => setDraft(value ?? ""), [value]);
  return (
    <textarea
      className={className}
      rows={rows}
      value={draft}
      placeholder={placeholder}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => { if (draft !== (value ?? "")) void onCommit(draft); }}
    />
  );
}

export function StudyPage() {
  const { data, run } = useWorkspace();
  const { start } = useTimer();
  const [params, setParams] = useSearchParams();
  const newOpen = params.get("new") === "1";
  const closeLogForm = () => { setLogFormOpen(false); setEditingLog(null); setParams({}); };
  const [selectedDate, setSelectedDate] = useState(localDate());
  const [range, setRange] = useState<7 | 14 | 30>(14);
  const [subject, setSubject] = useState("all");
  const [logFormOpen, setLogFormOpen] = useState(false);
  const [editingLog, setEditingLog] = useState<Record<string, any> | null>(null);
  const [deletingLog, setDeletingLog] = useState<Record<string, any> | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const pointsByLog = useMemo(() => {
    const map = new Map<string, Record<string, any>[]>();
    for (const point of data.studyPoints) {
      const list = map.get(point.log_id) ?? [];
      list.push(point);
      map.set(point.log_id, list);
    }
    for (const list of map.values()) list.sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0));
    return map;
  }, [data.studyPoints]);

  const dayLogs = useMemo(
    () => data.studyLogs.filter((log) => log.log_date === selectedDate).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))),
    [data.studyLogs, selectedDate],
  );

  const dayPoints = dayLogs.flatMap((log) => pointsByLog.get(log.id) ?? []);
  const dayMinutes = dayLogs.reduce((sum, log) => sum + Number(log.minutes || 0), 0);
  const masteredCount = dayPoints.filter((point) => point.mastery === "master").length;
  const gapPoints = data.studyPoints.filter((point) => ["need", "none"].includes(point.mastery));

  const streak = useMemo(() => {
    const dates = new Set(data.studyLogs.map((log) => log.log_date));
    let count = 0;
    let cursor = localDate();
    while (dates.has(cursor) && count < 3650) {
      count += 1;
      cursor = addDays(cursor, -1);
    }
    return count;
  }, [data.studyLogs]);

  const activeEntry = data.timeEntries.find((entry) => !entry.ended_at) ?? null;
  const recentDays = useMemo(() => {
    const today = localDate();
    return [...new Set(data.studyLogs.map((log) => log.log_date))]
      .filter((date) => date <= today && date >= addDays(today, -30))
      .sort()
      .reverse();
  }, [data.studyLogs]);

  const subjects = useMemo(() => [...new Set(data.studyLogs.map((log) => log.subject).filter(Boolean))], [data.studyLogs]);

  const chartData = useMemo(() => {
    const days: Array<{ date: string; label: string; minutes: number; points: number }> = [];
    for (let offset = range - 1; offset >= 0; offset -= 1) {
      const date = addDays(localDate(), -offset);
      const logs = data.studyLogs.filter((log) => log.log_date === date && (subject === "all" || log.subject === subject));
      const pointCount = logs.reduce((sum, log) => sum + (pointsByLog.get(log.id)?.length ?? 0), 0);
      days.push({
        date,
        label: date.slice(5).replace("-", "/"),
        minutes: logs.reduce((sum, log) => sum + Number(log.minutes || 0), 0),
        points: pointCount,
      });
    }
    return days;
  }, [data.studyLogs, pointsByLog, range, subject]);

  const addPoint = async (logId: string, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const order = (pointsByLog.get(logId)?.length ?? 0) + 1;
    await run(() => api.create("studyPoints", { log_id: logId, name: trimmed, mastery: "need", kind: "theory", scenario: "", sort_order: order }));
  };

  const updatePoint = async (pointId: string, patch: Record<string, any>) => {
    await run(() => api.update("studyPoints", pointId, patch));
  };

  const linkToPlan = async (point: Record<string, any>) => {
    await run(() => api.linkStudyPoint(point.id, point.name, localDate()));
  };

  return (
    <div>
      <PageHeader
        icon={<ModuleArtwork module="study" />}
        eyebrow="持续积累"
        title="学习记录"
        description="按天记录学了什么，知识点分掌握程度和理论/应用两类，标了没掌握的会进待补清单。"
        actions={<Button onClick={() => { setEditingLog(null); setLogFormOpen(true); }}><Plus size={18} />添加学习记录</Button>}
      />

      <div className="study-toolbar">
        <label className="date-control study-date"><span>查看日期</span><input type="date" value={selectedDate} onChange={(event) => setSelectedDate(event.target.value)} /></label>
        <div className="study-stat"><Clock size={15} /><span>今日时长</span><strong>{formatDuration(dayMinutes)}</strong></div>
        <div className="study-stat"><BookOpen size={15} /><span>知识点</span><strong>{dayPoints.length}</strong></div>
        <div className="study-stat"><CheckCircle size={15} /><span>已掌握</span><strong>{masteredCount}/{dayPoints.length}</strong></div>
        <div className="study-stat"><Lightning size={15} /><span>连续学习</span><strong>{streak} 天</strong></div>
      </div>

      {recentDays.length ? (
        <div className="study-days" role="group" aria-label="最近 30 天的学习记录">
          <span>最近 30 天</span>
          {recentDays.map((date) => (
            <button key={date} className={selectedDate === date ? "active" : ""} onClick={() => setSelectedDate(date)}>{date.slice(5)}</button>
          ))}
        </div>
      ) : null}

      <Section
        title="学习曲线"
        description="柱子是每天的学习分钟数，折线是当天新增的知识点"
        action={
          <div className="study-chart-controls">
            <div className="segmented" role="group" aria-label="时间范围">
              {([7, 14, 30] as const).map((value) => (
                <button key={value} className={range === value ? "active" : ""} onClick={() => setRange(value)}>近 {value} 天</button>
              ))}
            </div>
            <select aria-label="按科目筛选" value={subject} onChange={(event) => setSubject(event.target.value)}>
              <option value="all">全部科目</option>
              {subjects.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </div>
        }
      >
        <div className="study-chart">
          <ResponsiveContainer width="100%" height={240}>
            <ComposedChart data={chartData} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
              <CartesianGrid strokeDasharray="3 4" stroke="color-mix(in srgb, var(--border) 70%, transparent)" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 10 }} stroke="var(--text-faint)" tickLine={false} axisLine={false} />
              <YAxis yAxisId="minutes" tick={{ fontSize: 10 }} stroke="var(--text-faint)" tickLine={false} axisLine={false} />
              <YAxis yAxisId="points" orientation="right" tick={{ fontSize: 10 }} stroke="var(--text-faint)" tickLine={false} axisLine={false} allowDecimals={false} />
              <Tooltip
                contentStyle={{ borderRadius: 12, border: "1px solid var(--border)", background: "var(--popover-bg)", fontSize: 11, boxShadow: "var(--shadow-glass)" }}
                labelFormatter={(label) => `${label}`}
                formatter={(value: any, name: any) => [name === "学习分钟" ? `${value} 分钟` : `${value} 个`, name]}
              />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar yAxisId="minutes" dataKey="minutes" name="学习分钟" fill="var(--accent)" radius={[6, 6, 0, 0]} maxBarSize={26} />
              <Line yAxisId="points" type="monotone" dataKey="points" name="新增知识点" stroke="var(--palette-apricot)" strokeWidth={2} dot={{ r: 2.5 }} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </Section>

      <Section
        title={`${formatDayLabel(selectedDate)}的学习`}
        description="每条记录包含一个科目的时长、大致内容和知识点"
        action={<Button variant="secondary" size="sm" onClick={() => { setEditingLog(null); setLogFormOpen(true); }}><CalendarPlus size={16} />补一条</Button>}
      >
        {dayLogs.length ? (
          <div className="study-logs">
            {dayLogs.map((log) => {
              const points = pointsByLog.get(log.id) ?? [];
              const draft = drafts[log.id] ?? "";
              return (
                <article className="study-log" key={log.id}>
                  <header className="study-log-head">
                    <div className="study-log-title">
                      <strong>{log.subject}</strong>
                      <span className="study-log-minutes">{formatDuration(log.minutes)}</span>
                    </div>
                    <div className="study-log-actions">
                      <div className="study-minute-chips" aria-label="快速加时长">
                        {[15, 30, 60].map((step) => (
                          <button key={step} onClick={() => void run(() => api.update("studyLogs", log.id, { minutes: Number(log.minutes || 0) + step }))}>+{step}</button>
                        ))}
                      </div>
                      {activeEntry?.source === "study" && activeEntry.ref_id === log.id ? (
                        <button className="icon-button" title="暂停计时" onClick={() => void run(() => api.finishTimer("pause")).catch(() => undefined)}><Pause size={16} /></button>
                      ) : (
                        <button className="icon-button" title="开始学习" onClick={() => start({ title: `学习 · ${log.subject}`, source: "study", ref_type: "study_log", ref_id: log.id })}><Play size={16} /></button>
                      )}
                      <button className="icon-button" title="编辑这条记录" onClick={() => { setEditingLog(log); setLogFormOpen(true); }}><BookOpen size={16} /></button>
                      <button className="icon-button danger-text" title="移到回收站" onClick={() => setDeletingLog(log)}><Trash size={16} /></button>
                    </div>
                  </header>

                  <InlineText
                    className="study-summary"
                    value={log.summary ?? ""}
                    rows={3}
                    placeholder="今天大致学了什么，用几句话记下来（离开输入框自动保存）"
                    onCommit={(next) => run(() => api.update("studyLogs", log.id, { summary: next }), { quiet: true })}
                  />

                  <div className="study-points">
                    {points.map((point) => (
                      <div className="study-point" key={point.id}>
                        <span className="study-point-name">{point.name}</span>
                        <div className="mastery-group" role="group" aria-label={`${point.name} 的掌握情况`}>
                          {MASTERY.map((item) => (
                            <button
                              key={item.value}
                              className={classNames("mastery-chip", `tone-${item.tone}`, point.mastery === item.value && "active")}
                              aria-pressed={point.mastery === item.value}
                              onClick={() => void updatePoint(point.id, { mastery: item.value })}
                            >
                              {item.label}
                            </button>
                          ))}
                        </div>
                        <div className="kind-toggle" role="group" aria-label={`${point.name} 的类型`}>
                          <button className={point.kind === "theory" ? "active" : ""} aria-pressed={point.kind === "theory"} onClick={() => void updatePoint(point.id, { kind: "theory" })}>理论</button>
                          <button className={point.kind === "practice" ? "active" : ""} aria-pressed={point.kind === "practice"} onClick={() => void updatePoint(point.id, { kind: "practice" })}>应用</button>
                        </div>
                        <button className="icon-button danger-text" title="删除这个知识点" onClick={() => void run(() => api.remove("studyPoints", point.id))}><X size={14} /></button>
                        {point.kind === "practice" ? (
                          <InlineText
                            className="study-scenario"
                            value={point.scenario ?? ""}
                            rows={2}
                            placeholder="这个知识点用在哪里？例如：导航路径规划、网络路由"
                            onCommit={(next) => run(() => api.update("studyPoints", point.id, { scenario: next }), { quiet: true })}
                          />
                        ) : null}
                      </div>
                    ))}
                    <div className="study-point-add">
                      <input
                        value={draft}
                        placeholder="+ 添加知识点，回车保存"
                        onChange={(event) => setDrafts({ ...drafts, [log.id]: event.target.value })}
                        onKeyDown={(event) => {
                          if (event.key !== "Enter") return;
                          event.preventDefault();
                          void addPoint(log.id, draft).then(() => setDrafts({ ...drafts, [log.id]: "" }));
                        }}
                      />
                      <Button size="sm" variant="secondary" onClick={() => void addPoint(log.id, draft).then(() => setDrafts({ ...drafts, [log.id]: "" }))}>添加</Button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState
            title="这一天还没有学习记录"
            description="记一条：科目、学了多久、知识点各是什么。"
            action={<Button variant="secondary" onClick={() => { setEditingLog(null); setLogFormOpen(true); }}>添加学习记录</Button>}
          />
        )}
      </Section>

      <Section title="待补清单" description="标了「需要掌握」或「未掌握」的知识点，可以一键排进今天的计划">
        {gapPoints.length ? (
          <div className="study-gap-list">
            {gapPoints.map((point) => {
              const meta = masteryMeta(point.mastery);
              const linked = data.planItems.some((item) => item.source_entity_type === "study_point" && item.source_entity_id === point.id && item.status !== "done");
              return (
                <div className="study-gap-row" key={point.id}>
                  <span className={classNames("mastery-chip", `tone-${meta.tone}`, "active")}>{meta.label}</span>
                  <div className="study-gap-copy">
                    <strong>{point.name}</strong>
                    {point.kind === "practice" && point.scenario ? <small>{point.scenario}</small> : <small>{point.kind === "practice" ? "应用" : "理论"}</small>}
                  </div>
                  <Button size="sm" variant={linked ? "ghost" : "secondary"} disabled={linked} onClick={() => void linkToPlan(point)}>
                    {linked ? "已排进计划" : "排进今日计划"}
                  </Button>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="quiet-line">没有待补的知识点，掌握得不错。</p>
        )}
      </Section>

      <Modal
        open={logFormOpen || newOpen}
        title={editingLog?.id ? "编辑学习记录" : "添加学习记录"}
        description="时长不填也行，曲线里那天就只显示知识点。"
        onClose={closeLogForm}
      >
        <EntityForm
          fields={logFields}
          initial={{ log_date: selectedDate, ...editingLog }}
          onCancel={closeLogForm}
          onSubmit={async (values) => {
            if (editingLog?.id) await run(() => api.update("studyLogs", editingLog.id, values));
            else await run(() => api.create("studyLogs", values));
            closeLogForm();
          }}
        />
      </Modal>

      <ConfirmDialog
        open={Boolean(deletingLog)}
        title="把这条学习记录移到回收站？"
        description="这条记录下的知识点也会一起移走。"
        confirmLabel="移到回收站"
        danger
        onConfirm={async () => {
          if (!deletingLog) return;
          const target = deletingLog;
          setDeletingLog(null);
          await run(() => api.remove("studyLogs", target.id));
        }}
        onClose={() => setDeletingLog(null)}
      />
    </div>
  );
}

function formatDayLabel(date: string) {
  const today = localDate();
  if (date === today) return "今天";
  if (date === addDays(today, -1)) return "昨天";
  return new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric" }).format(new Date(`${date}T12:00:00`));
}
