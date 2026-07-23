import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

// 开发环境把 /api 代理到后端，规避跨域并复用同源
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const apiTarget = env.VITE_API_PROXY_TARGET || "http://127.0.0.1:3000";
  return ({
  plugins: [react()],
  optimizeDeps: {
    include: ["react", "react-dom", "react-router-dom", "lucide-react"],
    exclude: ["hls.js"],
  },
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: apiTarget,
        changeOrigin: true,
      },
      "/downloads": {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
  build: {
    // 拆分第三方依赖，浏览器可并行缓存，加快首屏与后续访问
    rollupOptions: {
      output: {
        manualChunks: {
          react: ["react", "react-dom", "react-router-dom"],
          icons: ["lucide-react"],
        },
      },
    },
    chunkSizeWarningLimit: 900,
  },
  });
});
