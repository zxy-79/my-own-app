import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { Check, Clock, ArrowRight, NotePencil, CalendarBlank, Plus, Barbell, ListPlus, Bug, ForkKnife } from "@phosphor-icons/react";
import { api } from "../api";
import { useWorkspace } from "../WorkspaceContext";
import { localDate, formatDuration, formatDate, formatDateTime, addDays, classNames } from "../utils";
import { Badge, Button, EmptyState, ErrorState, PageHeader, Section, Skeleton } from "../components/ui";
import { ModuleArtwork, type ModuleArtworkName } from "../components/ModuleArtwork";

const summaryMeta: Record<string, { title: string; route: string; module: ModuleArtworkName; empty: string }> = {
  dayflow: { title: "今日进程", route: "/dayflow", module: "dayflow", empty: "今天还没记进度" },
  study: { title: "学习记录", route: "/study", module: "study", empty: "今天还没学习" },
  knowledge: { title: "知识库", route: "/knowledge", module: "knowledge", empty: "还没有笔记" },
  development: { title: "开发工作", route: "/development", module: "development", empty: "暂无高优先级问题" },
  fitness: { title: "健身计划", route: "/fitness", module: "fitness", empty: "暂无近期训练" },
  entertainment: { title: "游戏娱乐", route: "/entertainment", module: "entertainment", empty: "暂无进行中的游戏" },
};

export function DashboardPage() {
  const date = localDate();
  const dashboard = useQuery({ queryKey: ["dashboard", date], queryFn: () => api.dashboard(date) });
  const { data, registerSaveHandler, run } = useWorkspace();
  const navigate = useNavigate();
  const activeMemo = useMemo(() => data.quickMemos.find((item) => !item.archived_at && !item.converted_id), [data.quickMemos]);
  const [memo, setMemo] = useState(activeMemo?.content ?? "");
  const [memoId, setMemoId] = useState<string | null>(activeMemo?.id ?? null);
  const [savedMemo, setSavedMemo] = useState(activeMemo?.content ?? "");
  const [memoError, setMemoError] = useState("");
  const memoInput = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (activeMemo && !memoId) { setMemo(activeMemo.content); setSavedMemo(activeMemo.content); setMemoId(activeMemo.id); }
  }, [activeMemo, memoId]);

  // 已经排进今天的条目先本地隐藏，避免仍然留在「需要关注」里
  const [scheduled, setScheduled] = useState<string[]>([]);
  // 「需要关注」点一下就完成，不再跳模块
  const completeAttention = async (item: Record<string, any>) => {
    const type = String(item.attention_type ?? "");
    const id = String(item.id);
    const title = String(item.display_title || item.title || item.name || item.content || "");
    if (type === "overdue") {
      await run(() => api.completePlan(id));
    } else {
      if (type === "deliverable") await run(() => api.update("consultingDeliverables", id, { status: "done" }));
      else if (type === "followup") await run(() => api.update("consultingFollowups", id, { status: "done" }));
      else if (type === "workout") await run(() => api.update("workouts", id, { status: "completed" }));
      // 非计划类没有完成记录，这里补一条零时长进度，保证今日进程里看得见
      const now = new Date().toISOString();
      await run(() => api.create("timeEntries", {
        entry_date: date,
        title,
        source: "manual",
        started_at: now,
        ended_at: now,
        minutes: 0,
        crosses_midnight: 0,
        notes: "完成记录（未单独计时）",
      }));
    }
    await dashboard.refetch();
  };
  // 右侧「待」：把这条安排进今天的规划（开始时间取此刻）
  const scheduleAttention = async (item: Record<string, any>) => {
    const type = String(item.attention_type ?? "");
    const id = String(item.id);
    const title = String(item.display_title || item.title || item.name || item.content || "");
    const now = new Date();
    const clock = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    setScheduled((list) => [...list, id]);
    try {
      if (type === "overdue") {
        await run(() => api.postponePlan(id, date));
      } else {
        await run(() => api.create("planItems", {
          title,
          plan_date: date,
          start_time: clock,
          priority: "high",
          source_module: String(item.module ?? ""),
          source_entity_type: type,
          source_entity_id: id,
        }));
      }
      await dashboard.refetch();
    } catch {
      setScheduled((list) => list.filter((value) => value !== id));
    }
  };
  const persistMemo = useCallback(async () => {
    if (memo === savedMemo || (!memo.trim() && !memoId)) return;
    try {
      setMemoError("");
      if (memoId) await run(() => api.update("quickMemos", memoId, { content: memo }), { quiet: true });
      else {
        const created = await run(() => api.create("quickMemos", { content: memo }), { quiet: true });
        setMemoId(created.id);
      }
      setSavedMemo(memo);
    } catch (error) {
      setMemoError((error as Error).message);
      throw error;
    }
  }, [memo, memoId, run, savedMemo, setMemoId, setSavedMemo]);

  useEffect(() => {
    if (memo === savedMemo || (!memo.trim() && !memoId)) return;
    const timer = window.setTimeout(() => void persistMemo().catch(() => undefined), 700);
    return () => window.clearTimeout(timer);
  }, [memo, memoId, persistMemo, savedMemo]);

  useEffect(() => registerSaveHandler(persistMemo), [persistMemo, registerSaveHandler]);

  if (dashboard.isLoading) return <><PageHeader icon={<ModuleArtwork module="dashboard" />} eyebrow="今天" title="正在整理你的工作台" description="读取今天的计划和各模块状态" /><Skeleton lines={8} /></>;
  if (dashboard.error || !dashboard.data) return <ErrorState message={(dashboard.error as Error)?.message ?? "首页数据不可用"} onRetry={() => dashboard.refetch()} />;
  const value = dashboard.data;
  const visibleAttention = value.attention.filter((item) => !scheduled.includes(String(item.id)));
  return (
    <div className="dashboard-page">
      <PageHeader icon={<ModuleArtwork module="dashboard" />} eyebrow={new Intl.DateTimeFormat("zh-CN", { weekday: "long" }).format(new Date())} title={`${new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric" }).format(new Date())}，从重点开始`} description="今天的行动、提醒和工作生活状态都在这里。" actions={<Button onClick={() => navigate("/today?new=1")}><Plus size={17} />添加今日事项</Button>} />
      <div className="overview-strip">
        <div><span>今日进度</span><strong>{value.overview.progress}<small>%</small></strong></div>
        <div className="progress-track"><span style={{ width: `${value.overview.progress}%` }} /></div>
        <div><span>已完成</span><strong>{value.overview.completed}<small> / {value.overview.total}</small></strong></div>
        <div><span>已安排</span><strong>{formatDuration(value.overview.scheduledMinutes)}</strong></div>
      </div>
      <nav className="dashboard-command-strip glass-clear" aria-label="快速操作">
        <span>快速操作</span>
        <button onClick={() => navigate("/today?new=1")}><ListPlus size={17} />新建计划</button>
        <button onClick={() => memoInput.current?.focus()}><NotePencil size={17} />记录备忘</button>
        <button onClick={() => navigate("/development?new=work-item")}><Bug size={17} />添加工作项</button>
        <button onClick={() => navigate("/fitness?new=workout")}><Barbell size={17} />记录训练</button>
        <button onClick={() => navigate("/diet?new=meal")}><ForkKnife size={17} />记录饮食</button>
      </nav>
      <Section title="需要关注" description="逾期、跟进与今日提醒：点左侧圆圈=完成并记进今日进度；点右侧「待」=排进今日规划">
        {visibleAttention.length ? (
          <div className="attention-list">
            {visibleAttention.map((item) => {
              const title = String(item.display_title || item.title || item.name || item.content || "");
              return (
                <div className="attention-row" key={`${item.attention_type}-${item.id}`}>
                  <button type="button" className="attention-done" title="标记完成" aria-label={`完成 ${title}`} onClick={() => void completeAttention(item)} />
                  <div className="attention-copy">
                    <strong>{title}</strong>
                    <small>{item.due_date ? `截止 ${formatDate(item.due_date)}` : item.followup_at ? `跟进 ${formatDate(item.followup_at)}` : "需要处理"}</small>
                  </div>
                  <button type="button" className="attention-schedule" title="排进今日规划" onClick={() => void scheduleAttention(item)}>待</button>
                </div>
              );
            })}
          </div>
        ) : <p className="quiet-line">目前没有需要关注的事。</p>}
      </Section>
      <DashboardPulse applications={data.applications} studyLogs={data.studyLogs} studyPoints={data.studyPoints} date={date} onNavigate={navigate} />
      <div className="dashboard-grid">
        <div className="dashboard-primary">
          <Section title="今日时间线" description="有明确开始时间的事项" action={<Button variant="ghost" size="sm" onClick={() => navigate("/today")}>打开计划<ArrowRight size={15} /></Button>}>
            {value.timeline.length ? <div className="timeline-list">{value.timeline.map((item) => <PlanRow key={item.id} item={item} onToggle={() => run(() => (item.status === "done" ? api.reopenPlan(item.id) : api.completePlan(item.id)))} onOpenSource={item.source_module ? () => navigate(sourceRoutes[item.source_module] ?? "/today") : undefined} />)}</div> : <EmptyState title="今天还没有时间安排" description="把最重要的一件事放进时间线。" action={<Button variant="secondary" size="sm" onClick={() => navigate("/today?new=1")}>添加事项</Button>} />}
          </Section>
          <Section title="待安排" description="属于今天，但还没有具体时间">
            {value.unscheduled.length ? <div className="plain-list">{value.unscheduled.map((item) => <PlanRow key={item.id} item={item} onToggle={() => run(() => (item.status === "done" ? api.reopenPlan(item.id) : api.completePlan(item.id)))} onOpenSource={item.source_module ? () => navigate(sourceRoutes[item.source_module] ?? "/today") : undefined} />)}</div> : <p className="quiet-line">所有今日事项都已经安排妥当。</p>}
          </Section>
        </div>
        <aside className="dashboard-aside">
          <Section title="快速备忘" description="停顿后自动保存" className="memo-section">
            <div className="memo-pad"><NotePencil size={19} /><textarea ref={memoInput} aria-label="快速备忘" value={memo} onChange={(event) => setMemo(event.target.value)} placeholder="记下一闪而过的想法……" />{memoError ? <small className="field-error">{memoError}</small> : null}</div>
            {memoId ? <div className="memo-actions"><Button size="sm" variant="ghost" onClick={async () => { await run(() => api.convertMemo(memoId, "planItems", { plan_date: date })); setMemo(""); setSavedMemo(""); setMemoId(null); }}>转为今日事项</Button><Button size="sm" variant="ghost" onClick={async () => { await run(() => api.convertMemo(memoId, "mediaContents", { stage: "idea" })); setMemo(""); setSavedMemo(""); setMemoId(null); }}>转为内容灵感</Button></div> : null}
          </Section>

        </aside>
      </div>
      <Section title="各模块摘要" description="只展示近期真正需要留意的内容">
        <div className="summary-grid">{Object.entries(summaryMeta).filter(([key]) => !Array.isArray(data.settings.dashboardModules) || data.settings.dashboardModules.includes(key)).map(([key, meta]) => {
          const summary = value.summaries[key];
          return <button className="summary-tile" data-module={key} key={key} onClick={() => navigate(meta.route)}><div className="summary-top"><ModuleArtwork module={meta.module} loading="lazy" /><span>{meta.title}</span><ArrowRight size={16} /></div>{summary ? <><strong>{summary.primary}</strong><small>{summary.secondary}</small></> : <small>{meta.empty}</small>}</button>;
        })}</div>
      </Section>
    </div>
  );
}

const sourceRoutes: Record<string, string> = { applications: "/applications", study: "/study", media: "/media", development: "/development", consulting: "/consulting", fitness: "/fitness", diet: "/diet", entertainment: "/entertainment" };

function countStudyStreak(dates: Set<string>, today: string): number {
  let streak = 0;
  for (let cursor = today; dates.has(cursor) && streak < 3650; cursor = addDays(cursor, -1)) streak += 1;
  return streak;
}

/** 求职投递与今日学习的两张速览卡：数据都从工作台快照里算，不额外请求接口。 */
function DashboardPulse({ applications, studyLogs, studyPoints, date, onNavigate }: {
  applications: Record<string, any>[];
  studyLogs: Record<string, any>[];
  studyPoints: Record<string, any>[];
  date: string;
  onNavigate: (to: string) => void;
}) {
  const waiting = applications.filter((item) => item.status === "applied").length;
  const interviewing = applications.filter((item) => ["scheduled", "first_round", "second_round"].includes(item.status)).length;
  const weekApplied = applications.filter((item) => String(item.applied_date ?? item.created_at ?? "").slice(0, 10) >= addDays(date, -6)).length;
  const upcoming = applications
    .filter((item) => item.interview_at && String(item.interview_at) >= `${date}T00:00`)
    .reduce<Record<string, any> | undefined>((earliest, item) => (!earliest || String(item.interview_at) < String(earliest.interview_at) ? item : earliest), undefined);

  const todayLogs = studyLogs.filter((log) => log.log_date === date);
  const todayLogIds = new Set(todayLogs.map((log) => log.id));
  const todayPoints = studyPoints.filter((point) => todayLogIds.has(point.log_id));
  const minutes = todayLogs.reduce((sum, log) => sum + Number(log.minutes || 0), 0);
  const mastered = todayPoints.filter((point) => point.mastery === "master").length;
  const gap = studyPoints.filter((point) => ["need", "none"].includes(point.mastery)).length;
  const streak = countStudyStreak(new Set(studyLogs.map((log) => log.log_date)), date);

  return (
    <div className="dashboard-pulse">
      <button className="pulse-card" onClick={() => onNavigate("/applications")}>
        <div className="pulse-head"><ModuleArtwork module="applications" loading="lazy" /><span>求职投递</span><ArrowRight size={16} /></div>
        <div className="pulse-metrics">
          <div><strong>{waiting}</strong><small>待回应</small></div>
          <div><strong>{interviewing}</strong><small>面试进行中</small></div>
          <div><strong>{weekApplied}</strong><small>本周新增</small></div>
        </div>
        <p className="pulse-foot">{upcoming ? `最近：${upcoming.company} · ${formatDateTime(upcoming.interview_at)}` : "还没有安排面试时间"}</p>
      </button>
      <button className="pulse-card" onClick={() => onNavigate("/study")}>
        <div className="pulse-head"><ModuleArtwork module="study" loading="lazy" /><span>今日学习</span><ArrowRight size={16} /></div>
        <div className="pulse-metrics">
          <div><strong>{minutes}</strong><small>分钟</small></div>
          <div><strong>{todayPoints.length}</strong><small>个知识点</small></div>
          <div><strong>{mastered}/{todayPoints.length}</strong><small>已掌握</small></div>
        </div>
        <p className="pulse-foot">{gap ? `还有 ${gap} 个知识点待补 · 连续学习 ${streak} 天` : `没有待补的知识点 · 连续学习 ${streak} 天`}</p>
      </button>
    </div>
  );
}

function PlanRow({ item, onToggle, onOpenSource }: { item: Record<string, any>; onToggle: () => Promise<any>; onOpenSource?: () => void }) {
  const done = item.status === "done";
  return <div className={classNames("plan-row", done && "is-done")}><button className="complete-control" aria-label={done ? "取消完成" : "标记完成"} aria-pressed={done} title={done ? "点击取消完成" : "标记完成"} onClick={() => void onToggle()}>{done ? <Check size={14} weight="bold" /> : null}</button>{item.start_time ? <span className="plan-time"><Clock size={14} />{item.start_time}</span> : <span className="plan-time"><CalendarBlank size={14} />待安排</span>}<div className="plan-copy"><strong>{item.display_title || item.title}</strong>{item.notes ? <small>{item.notes}</small> : null}{onOpenSource ? <button className="text-button source-link" onClick={onOpenSource}>打开来源 <ArrowRight size={13} /></button> : null}</div><Badge tone={item.priority === "high" ? "warning" : "neutral"}>{item.priority === "high" ? "高优先" : item.estimated_minutes ? `${item.estimated_minutes} 分钟` : "普通"}</Badge></div>;
}
