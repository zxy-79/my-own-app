import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Outlet, useLocation, useNavigation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  MagnifyingGlass, Plus, FloppyDisk, CheckCircle, WarningCircle, SidebarSimple,
  ArrowRight, Command, Power,
} from "@phosphor-icons/react";
import { api } from "../api";
import { useWorkspace } from "../WorkspaceContext";
import { formatDateTime, classNames } from "../utils";
import { normalizeAppearance } from "../appearance";
import { Button, IconButton, Modal, Skeleton, ErrorState, Badge } from "./ui";
import { AmbientEnvironment, chooseAmbientScene } from "./AmbientEnvironment";
import { ModuleArtwork, type ModuleArtworkName } from "./ModuleArtwork";
import { SidebarNav } from "./SidebarNav";
import { TimerLayer } from "./TimerLayer";
import type { Entity } from "../types";

const collectionRoutes: Record<string, string> = {
  planItems: "/today", timeEntries: "/dayflow", daySummaries: "/dayflow",
  applications: "/applications", studyLogs: "/study", studyPoints: "/study",
  mediaContents: "/media", devProjects: "/development", devMilestones: "/development",
  devWorkItems: "/development", devLogs: "/development", clients: "/consulting", consultingProjects: "/consulting",
  consultingInteractions: "/consulting", consultingDeliverables: "/consulting", consultingFollowups: "/consulting",
  consultingTimeEntries: "/consulting", workoutTemplates: "/fitness", workouts: "/fitness", bodyMetrics: "/fitness",
  nutritionTargets: "/diet", foods: "/diet", meals: "/diet", mealItems: "/diet", entertainmentItems: "/entertainment",
  playSessions: "/entertainment", quickMemos: "/", knowledgeBases: "/knowledge", knowledgeGroups: "/knowledge", knowledgeNotes: "/knowledge",
  financeAccounts: "/finance", financeCategories: "/finance", financeTransactions: "/finance", financeDebts: "/finance",
  financeDebtPayments: "/finance", financeBudgets: "/finance", financeRecurring: "/finance",
};

const routeMeta: Record<string, { label: string; module: ModuleArtworkName; tone: string; index: string }> = {
  "/": { label: "首页总览", module: "dashboard", tone: "sky", index: "00" },
  "/today": { label: "今日计划", module: "today", tone: "cyan", index: "01" },
  "/dayflow": { label: "今日进程", module: "dayflow", tone: "amber", index: "02" },
  "/study": { label: "学习记录", module: "study", tone: "violet", index: "03" },
  "/knowledge": { label: "知识库", module: "knowledge", tone: "teal", index: "03b" },
  "/applications": { label: "求职投递", module: "applications", tone: "rose", index: "04" },
  "/media": { label: "自媒体", module: "media", tone: "coral", index: "05" },
  "/development": { label: "开发工作", module: "development", tone: "teal", index: "06" },
  "/consulting": { label: "咨询工作", module: "consulting", tone: "amber", index: "07" },
  "/fitness": { label: "健身计划", module: "fitness", tone: "sage", index: "08" },
  "/diet": { label: "饮食计划", module: "diet", tone: "apricot", index: "09" },
  "/entertainment": { label: "游戏娱乐", module: "entertainment", tone: "indigo", index: "10" },
  "/finance": { label: "财务", module: "finance", tone: "amber", index: "10b" },
  "/settings": { label: "数据与设置", module: "settings", tone: "graphite", index: "11" },
};

export function AppLayout() {
  const { data, run, saveNow, saveStatus } = useWorkspace();
  const location = useLocation();
  const navigation = useNavigation();
  const navigating = navigation.state !== "idle";
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [exitState, setExitState] = useState<"idle" | "saving" | "done" | "error">("idle");
  const [toast, setToast] = useState<string | null>(null);
  const system = useQuery({ queryKey: ["system"], queryFn: api.systemStatus, staleTime: 30_000 });
  const currentPage = routeMeta[location.pathname] ?? routeMeta["/"];
  const appearance = normalizeAppearance(data.settings.appearance);
  const appName = String(data.settings.appName ?? "").trim() || "木子工作台";
  const saveAppName = async () => {
    if (nameDraft === null) return;
    const next = nameDraft.trim();
    setNameDraft(null);
    if (next === String(data.settings.appName ?? "")) return;
    await run(() => api.saveSettings({ appName: next }), { quiet: true }).catch(() => undefined);
  };
  const theme = data.settings.theme === "dark" ? "dark" : "light";
  const ambientScene = chooseAmbientScene(currentPage.module, theme);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.appearance = appearance;
  }, [appearance, theme]);

  useEffect(() => {
    document.title = appName;
  }, [appName]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, []);

  // 请求失败时给一句明确的话，不再「点了没反应」
  useEffect(() => {
    const onError = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      setToast(detail || "操作失败，请重试");
    };
    window.addEventListener("muzi:error", onError);
    return () => window.removeEventListener("muzi:error", onError);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 6000);
    return () => window.clearTimeout(timer);
  }, [toast]);
  // 手机上点完导航就自动收起抽屉。
  useEffect(() => { setMobileNavOpen(false); }, [location.pathname]);

  // 主屏 App（standalone）内：屏幕任意位置向右滑拉出侧栏。
  // 浏览器里有"返回"手势抢同一动作，所以只在主屏 App 里启用。
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const standalone = window.matchMedia("(display-mode: standalone)").matches
      || (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    if (!standalone) return;
    // 手指落点是否在「能左右滚动」的区域里（日历、日志翻页等）
    const insideHorizontalScroller = (node: HTMLElement | null): boolean => {
      let element: HTMLElement | null = node;
      while (element && element !== document.body) {
        const style = window.getComputedStyle(element);
        if (/(auto|scroll)/.test(style.overflowX) && element.scrollWidth > element.clientWidth + 4) return true;
        element = element.parentElement;
      }
      return false;
    };
    let startX = 0;
    let startY = 0;
    let armed = false;
    const onStart = (event: TouchEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("[data-no-drawer-swipe]")) return;
      if (insideHorizontalScroller(target)) return;
      const touch = event.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      armed = true;
    };
    const onMove = (event: TouchEvent) => {
      if (!armed) return;
      const touch = event.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      if (dx > 70 && Math.abs(dy) < 50) {
        armed = false;
        setMobileNavOpen(true);
      }
    };
    const onEnd = () => { armed = false; };
    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: true });
    window.addEventListener("touchend", onEnd, { passive: true });
    return () => {
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
    };
  }, []);

  // 环境层视差：滚动时让背景以极低速率位移，玻璃背后才有东西可折射。
  // 只写一个 CSS 变量并由合成层处理，不触发 React 重渲染。
  useEffect(() => {
    const root = document.documentElement;
    if (appearance !== "liquid") {
      root.style.removeProperty("--ambient-shift");
      return;
    }
    // 视差是纯增强。任何一个依赖的浏览器 API 缺席都必须静默降级，
    // 绝不能让整个应用外壳挂掉。
    if (typeof window.requestAnimationFrame !== "function") return;
    const motion = typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : null;
    let frame = 0;
    const apply = () => {
      frame = 0;
      // 夹在 ±110px：环境层只向外扩了 14%，位移超过这个量长页面底部会露边。
      root.style.setProperty("--ambient-shift", String(Math.max(-110, Math.min(0, Math.round(window.scrollY * -0.04)))));
    };
    const onScroll = () => { if (!frame) frame = window.requestAnimationFrame(apply); };
    const sync = () => {
      window.removeEventListener("scroll", onScroll);
      if (motion?.matches) { root.style.setProperty("--ambient-shift", "0"); return; }
      window.addEventListener("scroll", onScroll, { passive: true });
      apply();
    };
    sync();
    motion?.addEventListener("change", sync);
    return () => {
      motion?.removeEventListener("change", sync);
      window.removeEventListener("scroll", onScroll);
      if (frame) window.cancelAnimationFrame(frame);
      root.style.removeProperty("--ambient-shift");
    };
  }, [appearance]);

  const saveAndExit = async () => {
    if (exitState === "saving" || exitState === "done") return;
    setExitState("saving");
    try {
      await saveNow();
      await api.saveAndExit();
      setExitState("done");
      document.title = "木子工作台已安全退出";
    } catch {
      setExitState("error");
    }
  };

  return (
    <TimerLayer>
    <div
      className={classNames("app-shell", appearance === "neo" && "neo-shell", collapsed && "sidebar-collapsed")}
      data-appearance={appearance}
      data-module={currentPage.module}
      data-ambient={ambientScene}
    >
      {appearance === "liquid" ? <AmbientEnvironment scene={ambientScene} /> : appearance === "notebook" ? <NotebookEnvironment /> : null}
      <a className="skip-link" href="#main-content">跳到主要内容</a>
      <div className={classNames("sidebar-backdrop", mobileNavOpen && "is-visible")} role="presentation" onClick={() => setMobileNavOpen(false)} />
      <aside className={classNames("sidebar", "glass-regular", mobileNavOpen && "is-open")}>
        <div className="brand"><div className="brand-mark" aria-hidden="true"><img src={appearance === "neo" ? "/assets/neo/muzi-app-icon-brand.png" : "/assets/brand/muzi-mark.svg"} alt="" draggable={false} /></div><div className="brand-copy">{nameDraft === null ? <strong className="brand-name" title="双击修改名称" onDoubleClick={() => setNameDraft(appName)}>{appName}</strong> : <input className="brand-name-input" aria-label="应用名称" autoFocus value={nameDraft} onFocus={(event) => event.currentTarget.select()} onChange={(event) => setNameDraft(event.target.value)} onBlur={() => void saveAppName()} onKeyDown={(event) => { if (event.key === "Enter") void saveAppName(); if (event.key === "Escape") setNameDraft(null); }} />}<span>本地个人空间</span></div>{appearance === "neo" ? <span className="brand-edition">NEO / PERSONAL CONTROL DESK</span> : null}</div>
        <Button className="quick-create" onClick={() => setQuickOpen(true)}><Plus size={18} />快速新增</Button>
        <SidebarNav appearance={appearance} onNavigateStart={() => setMobileNavOpen(false)} />
        <div className="sidebar-foot">
          <div className={classNames("local-state", system.data?.backupStatus?.state === "error" && "backup-error")}><span className="status-dot" /><div><strong>{system.data?.backupStatus?.state === "error" ? "自动备份失败" : "仅保存在这台电脑"}</strong><small>{system.data?.backupStatus?.state === "error" ? system.data.backupStatus.lastError : system.data?.latestBackup ? `备份于 ${formatDateTime(system.data.latestBackup.createdAt)}` : "等待首次备份"}</small></div></div>
        </div>
      </aside>
      <div className="app-main">
        <header className="topbar glass-clear" data-navigating={navigating ? "true" : "false"}>
          <div className="topbar-left">
            <IconButton label={mobileNavOpen ? "收起导航" : collapsed ? "展开导航" : "收起导航"} onClick={() => { if (window.matchMedia("(max-width: 760px)").matches) setMobileNavOpen((value) => !value); else setCollapsed((value) => !value); }}><SidebarSimple size={20} /></IconButton>
            <span className="toolbar-page-icon" data-tone={currentPage.tone} aria-hidden="true"><ModuleArtwork module={currentPage.module} /></span>
            <div className="toolbar-context"><strong>{currentPage.label}</strong><span>{new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", weekday: "long" }).format(new Date())}</span></div>
            {appearance === "neo" ? <span className="topbar-index">{currentPage.index} / 11</span> : null}
          </div>
          <div className="topbar-actions">
            <button className="search-trigger glass-clear" aria-label="搜索所有内容" title="搜索所有内容" onClick={() => setSearchOpen(true)}><MagnifyingGlass size={18} /><span>搜索所有内容</span><kbd><Command size={12} />K</kbd></button>
            <Button className="topbar-create" variant="secondary" size="sm" onClick={() => setQuickOpen(true)}><Plus size={16} />快速新建</Button>
            <Button className="manual-save" variant="secondary" size="sm" loading={saveStatus === "saving"} onClick={() => void saveNow().catch(() => undefined)}><FloppyDisk size={16} />手动保存</Button>
            <Button className="save-exit" variant="ghost" size="sm" loading={exitState === "saving"} disabled={exitState === "done"} onClick={() => void saveAndExit()}><Power size={16} />{exitState === "error" ? "退出失败，重试" : "保存并退出"}</Button>
            <SaveIndicator status={saveStatus} />
          </div>
        </header>
        <main className="page-container" id="main-content" tabIndex={-1}><div className="page-fade" key={location.pathname}><Outlet /></div></main>
      </div>
      <SearchModal open={searchOpen} onClose={() => setSearchOpen(false)} />
      <QuickCreateModal open={quickOpen} onClose={() => setQuickOpen(false)} />
      {exitState === "done" ? <ExitScreen /> : null}
      {toast ? createPortal(
        <div className="error-toast" role="alert">
          <span>{toast}</span>
          <button type="button" onClick={() => setToast(null)} aria-label="关闭提示">×</button>
        </div>,
        document.body,
      ) : null}
    </div>
    </TimerLayer>
  );
}


function NotebookEnvironment() {
  return <div className="notebook-environment" aria-hidden="true" />;
}

function ExitScreen() {
  return <div className="exit-screen" role="status"><div className="exit-card"><CheckCircle size={32} weight="fill" /><strong>数据已保存，木子工作台已安全退出</strong><p>现在可以关闭这个页面。下次双击启动图标，会重新启动并打开工作台。</p></div></div>;
}

function SaveIndicator({ status }: { status: "idle" | "saving" | "saved" | "error" }) {
  const values = {
    idle: { icon: FloppyDisk, label: "自动保存" },
    saving: { icon: FloppyDisk, label: "保存中" },
    saved: { icon: CheckCircle, label: "已保存" },
    error: { icon: WarningCircle, label: "保存失败" },
  } as const;
  const value = values[status];
  const Icon = value.icon;
  return <div className={`save-indicator save-${status}`} role="status"><Icon size={16} /><span>{value.label}</span></div>;
}

function SearchModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const navigate = useNavigate();
  const search = useQuery({ queryKey: ["search", query], queryFn: () => api.search(query), enabled: open && query.trim().length > 0 });
  const grouped = useMemo(() => {
    return (search.data ?? []).reduce<Record<string, Entity[]>>((result, item) => {
      (result[item.module] ??= []).push(item);
      return result;
    }, {});
  }, [search.data]);
  const moduleNames: Record<string, string> = { dashboard: "首页", today: "今日计划", media: "自媒体", development: "开发工作", consulting: "咨询工作", fitness: "健身计划", diet: "饮食计划", entertainment: "游戏娱乐" };
  return (
    <Modal open={open} title="搜索工作台" description="按模块查找标题、笔记和记录内容" onClose={onClose} wide>
      <div className="command-search glass-clear"><MagnifyingGlass size={20} /><input autoFocus aria-label="搜索关键词" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="输入关键词" /></div>
      <div className="search-results">
        {!query ? <div className="search-hint">输入内容开始搜索，按 Esc 关闭。</div> : search.isLoading ? <Skeleton lines={4} /> : search.error ? <ErrorState message={(search.error as Error).message} /> : search.data?.length === 0 ? <div className="search-hint">没有找到匹配内容。</div> : Object.entries(grouped).map(([module, items]) => (
          <section className="search-group" key={module}><h3>{moduleNames[module] ?? module}</h3>{items.map((item) => (
            <button key={`${item.collection}-${item.id}`} onClick={() => { navigate(collectionRoutes[item.collection] ?? "/"); onClose(); }}><span>{item.title || "未命名记录"}</span><ArrowRight size={16} /></button>
          ))}</section>
        ))}
      </div>
    </Modal>
  );
}

function QuickCreateModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const options = [
    { label: "今日事项", detail: "安排今天要执行的事情", route: "/today?new=1", tone: "cyan", module: "today" },
    { label: "求职投递", detail: "记录投过的一个岗位", route: "/applications?new=1", tone: "rose", module: "applications" },
    { label: "学习记录", detail: "记一条今天学了什么", route: "/study?new=1", tone: "violet", module: "study" },
    { label: "内容灵感", detail: "记录一个自媒体选题", route: "/media?new=1", tone: "coral", module: "media" },
    { label: "开发工作项", detail: "添加功能、需求或 Bug", route: "/development?new=work-item", tone: "teal", module: "development" },
    { label: "咨询跟进", detail: "安排客户后续联系", route: "/consulting?new=followup", tone: "amber", module: "consulting" },
    { label: "训练记录", detail: "开始或安排一次训练", route: "/fitness?new=workout", tone: "sage", module: "fitness" },
    { label: "餐食记录", detail: "记录计划或实际饮食", route: "/diet?new=meal", tone: "apricot", module: "diet" },
  ];
  return (
    <Modal open={open} title="快速新增" description="选择要记录的内容类型" onClose={onClose}>
      <div className="quick-grid">{options.map((option) => <button data-tone={option.tone} key={option.label} onClick={() => { navigate(option.route); onClose(); }}><span className="quick-option-icon"><ModuleArtwork module={option.module as ModuleArtworkName} /></span><div><Badge>{option.label}</Badge><p>{option.detail}</p></div><ArrowRight size={18} /></button>)}</div>
    </Modal>
  );
}
