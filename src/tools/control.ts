import { z } from "zod";
import { showBrowser, closeBrowser, newTab, getBrowserState } from "../browser.js";

// ── browser_show ──────────────────────────────────────────────────────────────

export const showSchema = z.object({}).describe("No parameters needed.");

export async function show(): Promise<string> {
  return showBrowser();
}

// ── browser_close ─────────────────────────────────────────────────────────────

export const closeSchema = z.object({}).describe("No parameters needed.");

export async function close(): Promise<string> {
  await closeBrowser();
  return "Browser closed and session reset.";
}

// ── browser_new_tab ───────────────────────────────────────────────────────────

export const newTabSchema = z.object({
  url: z
    .string()
    .optional()
    .describe("Optional URL to open in the new tab immediately"),
});

export async function openNewTab(
  input: z.infer<typeof newTabSchema>
): Promise<string> {
  const page = await newTab();
  if (input.url) {
    await page.goto(input.url, { waitUntil: "load", timeout: 30000 });
    return `New tab opened and navigated to: ${page.url()}`;
  }
  return "New tab opened (blank).";
}

// ── browser_status ────────────────────────────────────────────────────────────

export const statusSchema = z.object({}).describe("No parameters needed.");

export async function status(): Promise<string> {
  return JSON.stringify(getBrowserState());
}
