/**
 * The clipper in the background: the shortcut (Alt+R, or Option+R on a Mac) and the right-click menu. Both save
 * without opening anything, and a small note on the page says what happened, with Open to see it in Retold.
 */
import { browser, type Browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";

import { appBase, CannotSave, NotRunning, savePage, send, toast, type Saved } from "@/utils/retold";

export default defineBackground(() => {
  browser.runtime.onInstalled.addListener(() => {
    void browser.contextMenus.removeAll().then(() => {
      browser.contextMenus.create({ id: "save-page", title: "Save page to Retold", contexts: ["page"] });
      browser.contextMenus.create({ id: "save-link", title: "Save link to Retold", contexts: ["link"] });
      browser.contextMenus.create({ id: "save-selection", title: "Save selection to Retold", contexts: ["selection"] });
    });
  });

  browser.commands.onCommand.addListener((command, tab) => {
    if (command !== "save-page") return;
    void (async () => {
      const target = tab ?? (await browser.tabs.query({ active: true, currentWindow: true }))[0];
      if (target) await run(target, () => savePage(target));
    })();
  });

  // The extension's own pages can ask for the same save the shortcut makes. No web page can send this.
  browser.runtime.onMessage.addListener((message: unknown, sender) => {
    if (sender.id !== browser.runtime.id || typeof message !== "object" || message === null || (message as { type?: unknown }).type !== "save-tab") return;
    const tabId = (message as { tabId?: unknown }).tabId;
    if (typeof tabId !== "number") return;
    void browser.tabs.get(tabId).then((tab) => run(tab, () => savePage(tab)));
  });

  browser.contextMenus.onClicked.addListener((info, tab) => {
    if (!tab) return;
    if (info.menuItemId === "save-page") void run(tab, () => savePage(tab));
    if (info.menuItemId === "save-link" && info.linkUrl) void run(tab, () => send({ action: "link", url: info.linkUrl! }));
    if (info.menuItemId === "save-selection" && info.selectionText && tab.url) void run(tab, () => send({ action: "selection", url: tab.url!, ...(tab.title ? { title: tab.title } : {}), text: info.selectionText! }));
  });
});

async function run(tab: Browser.tabs.Tab, save: () => Promise<Saved>): Promise<void> {
  if (tab.id === undefined) return;
  try {
    const saved = await save();
    const href = "page" in saved ? `${await appBase()}${saved.page}` : undefined;
    if (saved.kind === "saved") await toast(tab.id, saved.existing ? "Already in Retold" : "Saved to Retold", saved.existing ? saved.title : `${saved.status?.detail ?? "It is in your Library."}${saved.status?.state === "reading" ? "…" : ""} Open it to see how it goes.`, href);
    else if (saved.kind === "followed") await toast(tab.id, `Following ${saved.name}`, "Its new posts join your daily issue.", href);
  } catch (error: unknown) {
    const text = error instanceof NotRunning ? "Retold isn't open" : "Couldn't save this";
    const detail = error instanceof NotRunning || error instanceof CannotSave ? error.message : "Something went wrong. Try again.";
    await toast(tab.id, text, detail);
  }
}
