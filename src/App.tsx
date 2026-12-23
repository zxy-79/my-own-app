import { lazy, Suspense, useEffect, type ReactNode } from "react";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import { AppLayout } from "./components/Layout";
import { ErrorState, Skeleton } from "./components/ui";
import { preloadAllRoutes } from "./preloadRoutes";

const DashboardPage = lazy(() => import("./pages/DashboardPage").then((module) => ({ default: module.DashboardPage })));
const TodayPage = lazy(() => import("./pages/TodayPage").then((module) => ({ default: module.TodayPage })));
const DayFlowPage = lazy(() => import("./pages/DayFlowPage").then((module) => ({ default: module.DayFlowPage })));
const ApplicationsPage = lazy(() => import("./pages/ApplicationsPage").then((module) => ({ default: module.ApplicationsPage })));
const StudyPage = lazy(() => import("./pages/StudyPage").then((module) => ({ default: module.StudyPage })));
const KnowledgePage = lazy(() => import("./pages/KnowledgePage").then((module) => ({ default: module.KnowledgePage })));
const MediaPage = lazy(() => import("./pages/MediaPage").then((module) => ({ default: module.MediaPage })));
const DevelopmentPage = lazy(() => import("./pages/DevelopmentPage").then((module) => ({ default: module.DevelopmentPage })));
const ConsultingPage = lazy(() => import("./pages/ConsultingPage").then((module) => ({ default: module.ConsultingPage })));
const FitnessPage = lazy(() => import("./pages/FitnessPage").then((module) => ({ default: module.FitnessPage })));
const DietPage = lazy(() => import("./pages/DietPage").then((module) => ({ default: module.DietPage })));
const EntertainmentPage = lazy(() => import("./pages/EntertainmentPage").then((module) => ({ default: module.EntertainmentPage })));
const FinancePage = lazy(() => import("./pages/FinancePage").then((module) => ({ default: module.FinancePage })));
const SettingsPage = lazy(() => import("./pages/SettingsPage").then((module) => ({ default: module.SettingsPage })));

function LazyPage({ children }: { children: ReactNode }) {
  return <Suspense fallback={<div className="route-fallback"><Skeleton lines={8} /></div>}>{children}</Suspense>;
}

const router = createBrowserRouter([
  {
    path: "/",
    element: <AppLayout />,
    errorElement: <div className="route-error"><ErrorState message="页面无法打开，请返回首页后重试。" /></div>,
    children: [
      { index: true, element: <LazyPage><DashboardPage /></LazyPage> },
      { path: "today", element: <LazyPage><TodayPage /></LazyPage> },
      { path: "dayflow", element: <LazyPage><DayFlowPage /></LazyPage> },
      { path: "applications", element: <LazyPage><ApplicationsPage /></LazyPage> },
      { path: "study", element: <LazyPage><StudyPage /></LazyPage> },
      { path: "knowledge", element: <LazyPage><KnowledgePage /></LazyPage> },
      { path: "media", element: <LazyPage><MediaPage /></LazyPage> },
      { path: "development", element: <LazyPage><DevelopmentPage /></LazyPage> },
      { path: "consulting", element: <LazyPage><ConsultingPage /></LazyPage> },
      { path: "fitness", element: <LazyPage><FitnessPage /></LazyPage> },
      { path: "diet", element: <LazyPage><DietPage /></LazyPage> },
      { path: "entertainment", element: <LazyPage><EntertainmentPage /></LazyPage> },
      { path: "finance", element: <LazyPage><FinancePage /></LazyPage> },
      { path: "settings", element: <LazyPage><SettingsPage /></LazyPage> },
    ],
  },
]);

export function App() {
  // 首屏渲染完、浏览器空闲时，把所有模块代码提前下好，切换时不再等下载
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if ("requestIdleCallback" in window) {
        (window as unknown as { requestIdleCallback: (cb: () => void) => void }).requestIdleCallback(() => preloadAllRoutes());
      } else {
        preloadAllRoutes();
      }
    }, 1500);
    return () => window.clearTimeout(timer);
  }, []);
  return <RouterProvider router={router} />;
}
