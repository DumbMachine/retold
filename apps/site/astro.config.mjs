import { defineConfig } from "astro/config";

// A static site: every page is built to HTML, and the demos are CSS with a little script.
export default defineConfig({
  output: "static",
  build: { inlineStylesheets: "auto" },
  server: { port: 4321 },
});
