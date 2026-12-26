import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import type { WorkspaceState } from "./types";

type SaveStatus = "idle" | "saving" | "saved" | "error";
type SaveHandler = () => Promise<void> | void;
/** quiet：后台自动保存用。成功时不动顶部“自动保存”提示；失败仍会显示红色“保存失败”。 */
type RunOptions = { quiet?: boolean };

type WorkspaceContextValue = {
  data: WorkspaceState;
  loading: boolean;
  error: string | null;
  saveStatus: SaveStatus;
  run: <T>(operation: () => Promise<T>, options?: RunOptions) => Promise<T>;
  saveNow: () => Promise<void>;
  registerSaveHandler: (handler: SaveHandler) => () => void;
  refresh: () => Promise<void>;
};

const emptyState: WorkspaceState = {
  planItems: [], quickMemos: [], timeEntries: [], daySummaries: [], knowledgeBases: [], knowledgeGroups: [], knowledgeNotes: [], applications: [], studyLogs: [], studyPoints: [], mediaContents: [], devProjects: [], devMilestones: [], devWorkItems: [], devLogs: [],
  clients: [], consultingProjects: [], consultingInteractions: [], consultingDeliverables: [], consultingFollowups: [], consultingTimeEntries: [],
  workoutTemplates: [], workoutTemplateExercises: [], workouts: [], workoutExercises: [], workoutSets: [], bodyMetrics: [], nutritionTargets: [],
  foods: [], meals: [], mealItems: [], entertainmentItems: [], playSessions: [],
  financeAccounts: [], financeCategories: [], financeTransactions: [], financeDebts: [], financeDebtPayments: [], financeBudgets: [], financeRecurring: [],
  settings: {}, trash: [],
};

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const saveHandlers = useRef(new Set<SaveHandler>());
  const query = useQuery({ queryKey: ["workspace"], queryFn: api.state, staleTime: 5_000 });

  // 页面从后台切回前台时刷新一次：手机和电脑同时用时，避免看到对方已经改过的旧状态
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      void queryClient.invalidateQueries({ queryKey: ["workspace"] });
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [queryClient]);
  useEffect(() => {
    if (saveStatus !== "saved") return;
    const timer = window.setTimeout(() => setSaveStatus("idle"), 1800);
    return () => window.clearTimeout(timer);
  }, [saveStatus]);

  // 每次写入只刷新必要的数据：system/backups 只在设置页用，没必要跟着刷
  const refreshSavedData = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["workspace"] }),
      queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
    ]);
  }, [queryClient]);

  const run = useCallback(async <T,>(operation: () => Promise<T>, options?: RunOptions) => {
    const quiet = Boolean(options?.quiet);
    if (!quiet) setSaveStatus("saving");
    try {
      const result = await operation();
      await refreshSavedData();
      if (quiet) {
        // 自动保存成功时保持右上角提示不动；如果之前是失败提示，恢复成普通状态。
        setSaveStatus((current) => (current === "error" ? "idle" : current));
      } else {
        setSaveStatus("saved");
      }
      return result;
    } catch (error) {
      setSaveStatus("error");
      throw error;
    }
  }, [refreshSavedData]);

  const registerSaveHandler = useCallback((handler: SaveHandler) => {
    saveHandlers.current.add(handler);
    return () => saveHandlers.current.delete(handler);
  }, []);

  const saveNow = useCallback(async () => {
    setSaveStatus("saving");
    try {
      for (const handler of [...saveHandlers.current]) await handler();
      await api.saveNow();
      await refreshSavedData();
      setSaveStatus("saved");
    } catch (error) {
      setSaveStatus("error");
      throw error;
    }
  }, [refreshSavedData]);

  const value = useMemo<WorkspaceContextValue>(() => ({
    data: query.data ?? emptyState,
    loading: query.isLoading,
    error: query.error instanceof Error ? query.error.message : null,
    saveStatus,
    run,
    saveNow,
    registerSaveHandler,
    refresh: async () => {
      await queryClient.invalidateQueries();
    },
  }), [query.data, query.isLoading, query.error, queryClient, registerSaveHandler, run, saveNow, saveStatus]);

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error("WorkspaceProvider is missing");
  return value;
}
