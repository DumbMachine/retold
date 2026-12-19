import { defineConfig } from "vite-plus";

// `vp run --cache` stores task results here. t3code points the same cache at a
// Cloudflare worker; a local cache is enough for this boilerplate.
export default defineConfig({
  run: {
    cache: true,
  },
});
