import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";

const apiOrigin = process.env.HELLO_API_ORIGIN ?? "http://127.0.0.1:4173";
const apiProxy = { target: apiOrigin, changeOrigin: true, timeout: 0, proxyTimeout: 0 };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    proxy: {
      "/api": { ...apiProxy },
      "/mcp": { ...apiProxy },
    },
  },
});
