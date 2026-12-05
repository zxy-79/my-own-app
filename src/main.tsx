import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App } from "./App";
import { WorkspaceProvider } from "./WorkspaceContext";
import { AuthGate } from "./AuthGate";
import "./styles.css";
import "./themes/notebook.css";
import "./neo.css";

const queryClient = new QueryClient({
  defaultOptions: {
    // 两台设备共用一个后端：切回窗口、断网恢复时自动拉最新数据，避免看到旧的计时状态
    queries: { retry: 1, refetchOnWindowFocus: true, refetchOnReconnect: true, staleTime: 5_000 },
    mutations: { retry: 0 },
  },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthGate>
        <WorkspaceProvider><App /></WorkspaceProvider>
      </AuthGate>
    </QueryClientProvider>
  </StrictMode>,
);
