import react from "@vitejs/plugin-react";
import { defineConfig } from "wxt";

// Retold runs on the reader's own computer and serves its app on a local port. The clipper reaches it there and
// nowhere else, so its only host permissions are the two loopback names, whatever the port.
export default defineConfig({
  vite: () => ({ plugins: [react()] }),
  manifest: ({ browser }) => ({
    name: "Retold Clipper",
    description: "Save the page you are on to Retold on this computer, to hear it retold.",
    permissions: ["activeTab", "scripting", "contextMenus", "storage", ...(process.env.CLIPPER_TEST ? ["tabs"] : [])],
    // A click on the button lends the clipper the tab it is on (activeTab). A test build, which cannot click,
    // is given every page instead; it is never published.
    host_permissions: ["http://127.0.0.1/*", "http://localhost/*", ...(process.env.CLIPPER_TEST ? ["<all_urls>"] : [])],
    action: { default_title: "Save to Retold (Alt+R)" },
    commands: {
      "save-page": {
        suggested_key: { default: "Alt+R", mac: "Alt+R" },
        description: "Save this page to Retold",
      },
    },
    ...(browser === "firefox" ? { browser_specific_settings: { gecko: { id: "clipper@retold.app", strict_min_version: "115.0" } } } : {}),
  }),
});
