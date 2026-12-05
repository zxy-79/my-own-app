import type { AppStore, Entity } from "./store.js";

function plusDays(date: string, days: number): string {
  const value = new Date(`${date}T12:00:00`);
  value.setDate(value.getDate() + days);
  return value.toISOString().slice(0, 10);
}

export function buildDashboard(store: AppStore, date: string): Record<string, any> {
  const planItems: Entity[] = store.list("planItems").map((item) => ({
    ...item,
    display_title: store.sourceTitle(item.source_entity_type, item.source_entity_id) || item.title,
  }));
  const todayItems = planItems.filter((item) => item.plan_date === date && item.status !== "cancelled");
  const timeline = todayItems.filter((item) => item.start_time).sort((a, b) => a.start_time.localeCompare(b.start_time));
  const unscheduled = todayItems.filter((item) => !item.start_time);
  const completed = todayItems.filter((item) => item.status === "done").length;
  const totalMinutes = todayItems.reduce((sum, item) => sum + Number(item.estimated_minutes || 0), 0);
  const horizon = plusDays(date, 3);

  const attention: Entity[] = [];
  attention.push(
    ...planItems
      .filter((item) => item.plan_date < date && !["done", "cancelled"].includes(item.status))
      .map((item) => ({ ...item, attention_type: "overdue", module: "today" })),
  );
  attention.push(
    ...store
      .list("consultingDeliverables")
      .filter((item) => item.due_date && item.due_date <= horizon && item.status !== "done")
      .map((item) => ({ ...item, attention_type: "deliverable", module: "consulting" })),
  );
  attention.push(
    ...store
      .list("consultingFollowups")
      .filter((item) => item.followup_at?.slice(0, 10) <= date && item.status !== "done")
      .map((item) => ({ ...item, attention_type: "followup", module: "consulting", title: item.content })),
  );
  attention.push(
    ...store
      .list("workouts")
      .filter((item) => item.workout_date === date && item.status !== "completed")
      .map((item) => ({ ...item, attention_type: "workout", module: "fitness", title: item.name })),
  );

  const devItems = store.list("devWorkItems");
  const workouts = store.list("workouts");
  const entertainment = store.list("entertainmentItems");

  return {
    date,
    overview: {
      completed,
      total: todayItems.length,
      progress: todayItems.length ? Math.round((completed / todayItems.length) * 100) : 0,
      scheduledMinutes: totalMinutes,
    },
    timeline,
    unscheduled,
    attention: attention.slice(0, 12),
    summaries: {
      dayflow: (() => {
        const todayEntries = store.list("timeEntries").filter((entry) => entry.entry_date === date && entry.ended_at);
        const minutes = todayEntries.reduce((sum, entry) => sum + Number(entry.minutes || 0), 0);
        const recent = [...todayEntries].sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)))[0];
        return {
          primary: `${todayEntries.length} 段 · ${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`,
          secondary: recent ? `最近：${String(recent.title)}` : "今天还没记进度",
        };
      })(),
      study: (() => {
        const logs = store.list("studyLogs").filter((log) => log.log_date === date);
        const minutes = logs.reduce((sum, log) => sum + Number(log.minutes || 0), 0);
        const gap = store.list("studyPoints").filter((point) => ["need", "none"].includes(String(point.mastery))).length;
        return {
          primary: minutes ? `今天 ${minutes} 分钟 · ${logs.length} 条` : "今天还没学习",
          secondary: gap ? `${gap} 个知识点待补` : "没有待补的知识点",
        };
      })(),
      knowledge: (() => {
        const notes = store.list("knowledgeNotes");
        const latest = [...notes].sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))[0];
        return {
          primary: `${notes.length} 篇笔记`,
          secondary: latest ? `最近：${String(latest.title)}` : "还没有笔记，去建一个",
        };
      })(),
      development: (() => {
        const high = devItems.filter((item) => item.priority === "high" && item.status !== "done");
        return {
          primary: high.length ? `${high.length} 项高优先级` : "暂无高优先级",
          secondary: high[0] ? `最急：${String(high[0].title)}` : "工作项都清空了",
        };
      })(),
      fitness: (() => {
        const next = workouts.filter((item) => item.workout_date >= date).sort((a, b) => String(a.workout_date).localeCompare(String(b.workout_date)))[0];
        return {
          primary: next ? `${String(next.workout_date).slice(5)} · ${String(next.body_part || "训练")}` : "暂无近期训练",
          secondary: next ? String(next.name) : "去安排一次",
        };
      })(),
      entertainment: (() => {
        const playing = entertainment.filter((item) => item.status === "playing");
        return {
          primary: playing.length ? `${playing.length} 个进行中` : "暂无进行中",
          secondary: playing[0] ? String(playing[0].title) : "想玩了去加一个",
        };
      })(),
    },
  };
}
