import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Pause, Stop } from "@phosphor-icons/react";
import { api } from "../api";
import { useWorkspace } from "../WorkspaceContext";
import { ConfirmDialog } from "./ui";

export type TimerTarget = { title: string; source: "fitness" | "study" | "entertainment" | "plan" | "manual"; ref_type?: string; ref_id?: string };

const sourceLabels: Record<string, string> = { fitness: "健身", study: "学习", entertainment: "游戏娱乐", plan: "今日计划", manual: "手动" };

const TimerContext = createContext<{ start: (target: TimerTarget) => void } | null>(null);

export function useTimer() {
  const value = useContext(TimerContext);
  if (!value) throw new Error("TimerLayer is missing");
  return value;
}

export function elapsedLabel(startedAt: string, now: number): string {
  const total = Math.max(0, Math.floor((now - new Date(startedAt).getTime()) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}

/** 全局计时：任何页面都能开始/暂停/结束，结束后由服务端写回来源模块与今日进度。 */
export function TimerLayer({ children }: { children: ReactNode }) {
  const { data, run } = useWorkspace();
  const [pending, setPending] = useState<TimerTarget | null>(null);
  const [tick, setTick] = useState(() => Date.now());
  const active = data.timeEntries.find((entry) => !entry.ended_at) ?? null;

  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);

  const start = useCallback((target: TimerTarget) => {
    if (active) {
      if (active.source === target.source && active.ref_id === (target.ref_id ?? "")) return;
      setPending(target);
      return;
    }
    void run(() => api.startTimer(target)).catch(() => undefined);
  }, [active, run]);

  const finish = (mode: "pause" | "stop") => run(() => api.finishTimer(mode)).catch(() => undefined);

  return (
    <TimerContext.Provider value={{ start }}>
      {children}
      {active ? (
        <div className="floating-timer" role="status">
          <span className="floating-timer-pulse" aria-hidden="true" />
          <div className="floating-timer-copy">
            <small>{sourceLabels[active.source] ?? "计时中"}</small>
            <strong>{active.title}</strong>
          </div>
          <span className="floating-timer-clock">{elapsedLabel(active.started_at, tick)}</span>
          <div className="floating-timer-actions">
            <button type="button" title="暂停" aria-label={`暂停 ${active.title}`} onClick={() => void finish("pause")}><Pause size={16} weight="fill" /></button>
            <button type="button" title="结束" aria-label={`结束 ${active.title}`} onClick={() => void finish("stop")}><Stop size={16} weight="fill" /></button>
          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={Boolean(pending)}
        title="先结束当前这条？"
        description={`「${active?.title ?? ""}」还在计时，结束它之后才会开始「${pending?.title ?? ""}」。`}
        confirmLabel="结束并开始新的"
        onConfirm={async () => {
          const next = pending;
          setPending(null);
          if (!next) return;
          await api.finishTimer("stop").catch(() => undefined);
          await run(() => api.startTimer(next));
        }}
        onClose={() => setPending(null)}
      />
    </TimerContext.Provider>
  );
}
