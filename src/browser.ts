import { chromium, Browser, BrowserContext, Page, BrowserType } from "playwright";

interface BrowserState {
  browser: Browser | null;
  context: BrowserContext | null;
  page: Page | null;
  headless: boolean;
  cdpMode: boolean;       // true = connected to user's real Chrome
  cdpEndpoint: string;    // e.g. http://localhost:9222
}

const state: BrowserState = {
  browser: null,
  context: null,
  page: null,
  headless: true,
  cdpMode: false,
  cdpEndpoint: "http://localhost:9222",
};

export async function getPage(): Promise<Page> {
  if (!state.browser || !state.browser.isConnected()) {
    if (state.cdpMode) {
      // Connect to the user's real Chrome via CDP
      state.browser = await chromium.connectOverCDP(state.cdpEndpoint);
      const contexts = state.browser.contexts();
      state.context = contexts[0] ?? await state.browser.newContext();
      const pages = state.context.pages();
      state.page = pages[0] ?? await state.context.newPage();
    } else {
      state.browser = await chromium.launch({
        headless: state.headless,
        args: state.headless ? [] : ["--start-maximized"],
      });
      state.context = await state.browser.newContext({
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        viewport: state.headless ? { width: 1280, height: 800 } : null,
      });
      state.page = await state.context.newPage();
    }
  }
  if (!state.page || state.page.isClosed()) {
    state.page = await state.context!.newPage();
  }
  return state.page;
}

export async function newTab(): Promise<Page> {
  if (!state.context) await getPage();
  const page = await state.context!.newPage();
  state.page = page;
  return page;
}

export async function connectRealChrome(endpoint = "http://localhost:9222"): Promise<string> {
  await closeBrowser();
  state.cdpMode = true;
  state.cdpEndpoint = endpoint;
  state.headless = false;
  const page = await getPage();
  return `Connected to real Chrome at ${endpoint}. Current page: ${page.url()}`;
}

export async function showBrowser(): Promise<string> {
  if (state.cdpMode) {
    return `Already connected to real Chrome at ${state.cdpEndpoint} — it's always visible.`;
  }
  const wasHeadless = state.headless;
  state.headless = false;
  if (state.browser?.isConnected()) {
    if (!wasHeadless) return "Browser is already visible.";
    const currentUrl = state.page?.url() ?? "about:blank";
    await closeBrowser();
    const page = await getPage();
    if (currentUrl !== "about:blank") await page.goto(currentUrl);
    return `Browser reopened in visible mode. URL: ${currentUrl}`;
  }
  await getPage();
  return "Browser opened in visible mode.";
}

export async function closeBrowser(): Promise<void> {
  if (state.page && !state.page.isClosed()) {
    if (!state.cdpMode) await state.page.close();
  }
  if (state.context && !state.cdpMode) await state.context.close();
  if (state.browser?.isConnected()) {
    if (state.cdpMode) {
      // Only disconnect, never close the user's real browser
      await state.browser.close();
    } else {
      await state.browser.close();
    }
  }
  state.page = null;
  state.context = null;
  state.browser = null;
  state.cdpMode = false;
}

export function getBrowserState() {
  return {
    active: !!state.browser?.isConnected(),
    headless: state.headless,
    cdpMode: state.cdpMode,
    cdpEndpoint: state.cdpMode ? state.cdpEndpoint : null,
    url: state.page?.url() ?? null,
  };
}
