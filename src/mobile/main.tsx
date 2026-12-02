import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MobileApp } from "./MobileApp";
import "./mobile.css";

createRoot(document.getElementById("mobile-root")!).render(
  <StrictMode>
    <MobileApp />
  </StrictMode>,
);

// 离线壳：只有在 https 或 localhost 下 serviceWorker 才可用
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/mobile-sw.js", { scope: "/" }).catch(() => undefined);
  });
}
