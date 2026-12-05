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
  "/settings": () => import("./pages/SettingsPage"),
};

const warmed = new Set<string>();

export function preloadRoute(route: string): void {
  if (warmed.has(route)) return;
  const load = loaders[route];
  if (!load) return;
  warmed.add(route);
  void load().catch(() => warmed.delete(route));
}
