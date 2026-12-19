import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { applyTheme, App } from "./App";
import { TrayPage } from "./tray-page";
import "./index.css";

applyTheme(initialDocumentTheme());

const root = document.getElementById("root");
if (!root) {
  throw new Error("Missing #root");
}

function initialDocumentTheme(): "light" | "dark" {
  const stored = localStorage.getItem("hello-theme");
  if (stored === "light" || stored === "dark") return stored;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

// The Mac app's menu-bar panel is its own small window with no shell and no player: see tray-page.tsx.
createRoot(root).render(<StrictMode>{window.location.pathname === "/tray" ? <TrayPage /> : <App />}</StrictMode>);
