/** 侧栏预加载：鼠标移上去或手指按下的瞬间就把目标页面的代码拉下来，切换时不再等下载。 */
const loaders: Record<string, () => Promise<unknown>> = {
  "/": () => import("./pages/DashboardPage"),
  "/today": () => import("./pages/TodayPage"),
  "/dayflow": () => import("./pages/DayFlowPage"),
  "/study": () => import("./pages/StudyPage"),
  "/knowledge": () => import("./pages/KnowledgePage"),
  "/applications": () => import("./pages/ApplicationsPage"),
  "/media": () => import("./pages/MediaPage"),
  "/development": () => import("./pages/DevelopmentPage"),
  "/consulting": () => import("./pages/ConsultingPage"),
  "/fitness": () => import("./pages/FitnessPage"),
  "/diet": () => import("./pages/DietPage"),
  "/entertainment": () => import("./pages/EntertainmentPage"),
  "/finance": () => import("./pages/FinancePage"),
  "/settings": () => import("./pages/SettingsPage"),
};

const warmed = new Set<string>();
const ALL_ROUTES = Object.keys(loaders);

export function preloadRoute(route: string): void {
  if (warmed.has(route)) return;
  const load = loaders[route];
  if (!load) return;
  warmed.add(route);
  void load().catch(() => warmed.delete(route));
}

/** 空闲时把所有模块的代码都下载好，之后切换不再等。 */
export function preloadAllRoutes(): void {
  for (const route of ALL_ROUTES) preloadRoute(route);
}