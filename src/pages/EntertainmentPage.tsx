import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Plus, GameController, Play, Pause, Stop, CalendarPlus, Timer, Star, PencilSimple } from "@phosphor-icons/react";
import { api } from "../api";
import { useWorkspace } from "../WorkspaceContext";
import { formatDate, formatDateTime, formatDuration, localDate } from "../utils";
import { Badge, Button, EmptyState, EntityForm, Modal, PageHeader, Section, type FieldDefinition } from "../components/ui";
import { ModuleArtwork } from "../components/ModuleArtwork";
import { useTimer } from "../components/TimerLayer";

const statusLabels: Record<string, string> = { wishlist: "游玩", playing: "正在进行", paused: "暂停中", completed: "已完成" };

export function EntertainmentPage() {
  const { data, run } = useWorkspace();
  const { start } = useTimer();
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState("playing");
  const [dialog, setDialog] = useState<{ type: string; item?: Record<string, any> } | null>(null);
  useEffect(() => { if (params.get("new")) setDialog({ type: "item" }); }, [params]);
  const close = () => { setDialog(null); setParams({}); };

  const activeEntry = data.timeEntries.find((entry) => !entry.ended_at) ?? null;
  const today = localDate();
  const [sessionDate, setSessionDate] = useState(today);
  // 「游玩」常驻；正在进行/暂停/已完成只保留今天有动静的（跨天还没结束的也保留）
  const hasTodayActivity = (id: string) => data.timeEntries.some((entry) => entry.ref_id === id && entry.entry_date === today);
  const items = data.entertainmentItems.filter((item) => {
    if (filter === "all") return true;
    if (item.status !== filter) return false;
    if (filter === "wishlist") return true;
    if (filter === "completed") return String(item.completed_date ?? "") === today;
    const running = activeEntry?.ref_id === item.id;
    return running || hasTodayActivity(item.id);
  });

  // 游玩时长来自今日进程里的计时记录，旧的 playSessions 记录一并展示。
  const minutesByItem = useMemo(() => {
    const map: Record<string, number> = {};
    for (const entry of data.timeEntries.filter((value) => value.source === "entertainment" && value.minutes)) {
      if (!entry.ref_id) continue;
      map[entry.ref_id] = (map[entry.ref_id] ?? 0) + Number(entry.minutes || 0);
    }
    return map;
  }, [data.timeEntries]);

  const recentSessions = useMemo(() => {
    const fromTimer = data.timeEntries
      .filter((entry) => entry.source === "entertainment" && entry.ended_at)
      .map((entry) => ({ id: `timer-${entry.id}`, gameId: entry.ref_id, startedAt: entry.started_at, date: String(entry.entry_date), minutes: entry.minutes, note: entry.title }));
    const fromLegacy = data.playSessions
      .filter((session) => session.ended_at)
      .map((session) => ({ id: `legacy-${session.id}`, gameId: session.entertainment_id, startedAt: session.started_at, date: String(session.started_at ?? "").slice(0, 10), minutes: session.duration_minutes, note: session.progress_note }));
    return [...fromTimer, ...fromLegacy]
      .filter((session) => session.date === sessionDate)
      .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))
      .slice(0, 30);
  }, [data.timeEntries, data.playSessions, sessionDate]);

  const startGame = (item: Record<string, any>) => start({ title: item.name, source: "entertainment", ref_type: "entertainment_item", ref_id: item.id });
  const pauseGame = () => run(() => api.finishTimer("pause")).catch(() => undefined);
  const stopGame = () => run(() => api.finishTimer("stop")).catch(() => undefined);
  // 暂停状态没有正在跑的计时，直接收尾即可。
  const completeGame = (item: Record<string, any>) => run(() => api.update("entertainmentItems", item.id, { status: "completed", completed_date: localDate() }));

  return (
    <div>
      <PageHeader icon={<ModuleArtwork module="entertainment" />} eyebrow="放松与进度" title="游戏娱乐" description="想玩、正在玩、暂停和已完成分开放，点开始游玩会自动记进今日进度。" actions={<Button onClick={() => setDialog({ type: "item" })}><Plus size={17} />添加游戏或活动</Button>} />

      {activeEntry && activeEntry.source === "entertainment" ? (
        <div className="now-playing">
          <div>
            <span className="live-dot" />
            <div>
              <small>正在进行</small>
              <strong>{data.entertainmentItems.find((item) => item.id === activeEntry.ref_id)?.name ?? activeEntry.title}</strong>
              <span>开始于 {formatDateTime(activeEntry.started_at)}</span>
            </div>
            <Button variant="secondary" onClick={() => void pauseGame()}><Pause size={16} />暂停</Button>
            <Button onClick={() => void stopGame()}><Stop size={16} />结束并记录</Button>
          </div>
        </div>
      ) : null}

      <div className="entertainment-toolbar"><div className="segmented">{["playing", "wishlist", "paused", "completed", "all"].map((value) => <button className={filter === value ? "active" : ""} key={value} onClick={() => setFilter(value)}>{value === "all" ? "全部" : statusLabels[value]}</button>)}</div></div>

      {items.length ? <div className="game-grid">{items.map((item) => {
        const running = activeEntry?.source === "entertainment" && activeEntry.ref_id === item.id;
        return (
          <article className="game-card" key={item.id}>
            <div className="game-cover">
              <GameController size={32} />
              <Badge tone={item.status === "playing" ? "accent" : item.status === "paused" ? "warning" : item.status === "completed" ? "success" : "neutral"}>{statusLabels[item.status]}</Badge>
            </div>
            <div className="game-content">
              <span>{item.platform || item.activity_type || "游戏"}</span>
              <h2>{item.name}</h2>
              <p>{item.progress || "尚未记录进度"}</p>
              <div className="next-goal"><small>下一次目标</small><strong>{item.next_goal || "随心继续"}</strong></div>
              <div className="game-meta">
                <span><Timer size={15} />{formatDuration(minutesByItem[item.id] || 0)}</span>
                {item.rating ? <span><Star size={15} weight="fill" />{item.rating}</span> : null}
              </div>
              <div className="game-actions">
                {running ? (
                  <>
                    <Button variant="secondary" size="sm" onClick={() => void pauseGame()}><Pause size={15} />暂停</Button>
                    <Button size="sm" onClick={() => void stopGame()}><Stop size={15} />结束</Button>
                  </>
                ) : item.status === "paused" ? (
                  <>
                    <Button size="sm" onClick={() => startGame(item)}><Play size={15} />继续</Button>
                    <Button variant="secondary" size="sm" onClick={() => void completeGame(item)}><Stop size={15} />结束</Button>
                  </>
                ) : (
                  <Button size="sm" onClick={() => startGame(item)}><Play size={15} />{item.status === "completed" ? "再玩一次" : "开始游玩"}</Button>
                )}
                <Button variant="ghost" size="sm" onClick={() => setDialog({ type: "item", item })}><PencilSimple size={15} />编辑</Button>
                <Button variant="ghost" size="sm" onClick={() => void run(() => api.create("planItems", { title: `娱乐：${item.name}`, plan_date: localDate(), source_module: "entertainment", source_entity_type: "entertainment_item", source_entity_id: item.id, priority: "low" }))}><CalendarPlus size={15} />安排时间</Button>
              </div>
            </div>
          </article>
        );
      })}</div> : <EmptyState title="这个分类还没有内容" description={filter === "wishlist" ? "想玩的先放这里，开始了再点开始游玩。" : "添加想玩的游戏或其他娱乐活动。"} action={<Button variant="secondary" onClick={() => setDialog({ type: "item" })}>添加内容</Button>} />}

      <Section title="游玩记录" description="选一天看看那天玩了什么、玩了多久" action={<input className="session-date" type="date" max={today} value={sessionDate} onChange={(event) => { if (event.target.value) setSessionDate(event.target.value); }} />}>
        {recentSessions.length ? <div className="session-list">{recentSessions.map((session) => { const item = data.entertainmentItems.find((value) => value.id === session.gameId); return <article key={session.id}><div><strong>{item?.name || "已删除项目"}</strong><small>{formatDate(session.startedAt)}</small></div><span>{formatDuration(session.minutes)}</span><p>{session.note && session.note !== item?.name ? session.note : "没有补充进度"}</p></article>; })}</div> : <p className="quiet-line">{sessionDate === today ? "今天还没有游玩记录。" : "这一天没有游玩记录。"}</p>}
      </Section>

      <EntertainmentDialog dialog={dialog} close={close} run={run} />
    </div>
  );
}

function EntertainmentDialog({ dialog, close, run }: any) {
  if (!dialog) return null;
  const fields: FieldDefinition[] = [
    { name: "name", label: "名称", required: true },
    { name: "platform", label: "平台", placeholder: "例如：Steam、Switch、桌游" },
    { name: "activity_type", label: "类型", type: "select", required: true, options: [{ value: "game", label: "游戏" }, { value: "movie", label: "影视" }, { value: "reading", label: "阅读" }, { value: "other", label: "其他" }] },
    { name: "status", label: "状态", type: "select", required: true, options: Object.entries(statusLabels).map(([value, label]) => ({ value, label })) },
    { name: "progress", label: "当前进度", type: "textarea" },
    { name: "next_goal", label: "下一次目标" },
    { name: "notes", label: "攻略或个人笔记", type: "textarea" },
    { name: "rating", label: "个人评分（0-10）", type: "number", step: "0.5" },
    { name: "completed_date", label: "完成日期", type: "date" },
  ];
  return <Modal open title={dialog.item?.id ? "编辑游戏或活动" : "添加游戏或活动"} description="新建默认放进「游玩」，点了开始游玩才会进正在进行。" onClose={close}><EntityForm fields={fields} initial={{ activity_type: "game", status: "wishlist", ...dialog.item }} onCancel={close} onSubmit={async (values) => { if (dialog.item?.id) await run(() => api.update("entertainmentItems", dialog.item.id, values)); else await run(() => api.create("entertainmentItems", values)); close(); }} /></Modal>;
}
