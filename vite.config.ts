import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    // Windows 上原生文件监听偶尔会漏事件，轮询更稳，避免开发时拿到旧模块
    watch: {
      usePolling: true,
      interval: 400,
      // e2e 的截图和 Chrome profile 都写在项目根目录下；Vite 对不在模块图里的文件
      // 变更会触发整页刷新，e2e 跑着跑着就把房主页面刷成别的玩家（共享 localStorage）。
      ignored: ["**/e2e/.artifacts/**", "**/.tmp/**", "**/coverage/**"],
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
