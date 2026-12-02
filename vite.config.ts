import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import process from "node:process";

export default defineConfig({
  // GitHub Pages 部署在 /仓库名/ 下，用 VITE_BASE 覆盖
  base: process.env.VITE_BASE || "/",
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 3000,
    proxy: {
      "/api": `http://127.0.0.1:${process.env.MUZI_PORT ?? "4317"}`,
    },
  },
  build: {
    outDir: "dist",
    rollupOptions: {
      // 桌面版与手机离线版是两个入口，共用一个 dist
      input: {
        main: "index.html",
        mobile: "mobile.html",
      },
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./tests/setup.ts"],
    include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"],
    coverage: {
      reporter: ["text", "html"],
    },
  },
});
