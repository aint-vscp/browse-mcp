import { chromium, Browser, BrowserContext, Page } from "playwright";

interface BrowserState {
  browser: Browser | null;
  context: BrowserContext | null;
  page: Page | null;
  headless: boolean;
}

const state: BrowserState = {
  browser: null,
  context: null,
  page: null,
  headless: true,
};

export async function getPage(): Promise<Page> {
  if (!state.browser || !state.browser.isConnected()) {
    state.browser = await chromium.launch({ headless: state.headless });
    state.context = await state.browser.newContext({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      viewport: { width: 1280, height: 800 },
    });
    state.page = await state.context.newPage();
  }
  if (!state.page || state.page.isClosed()) {
    state.page = await state.context!.newPage();
  }
  return state.page;
}

export async function newTab(): Promise<Page> {
  if (!state.context) {
    await getPage(); // ensures context exists
  }
  const page = await state.context!.newPage();
  state.page = page;
  return page;
}

export async function showBrowser(): Promise<string> {
  const wasHeadless = state.headless;
  state.headless = false;

  if (state.browser?.isConnected()) {
    if (!wasHeadless) return "Browser is already visible.";
    // Relaunch headed — save current URL
    const currentUrl = state.page?.url() ?? "about:blank";
    await closeBrowser();
    const page = await getPage();
    if (currentUrl !== "about:blank") await page.goto(currentUrl);
    return `Browser reopened in visible mode. Navigated to: ${currentUrl}`;
  }

  await getPage();
  return "Browser opened in visible mode.";
}

export async function closeBrowser(): Promise<void> {
  if (state.page && !state.page.isClosed()) await state.page.close();
  if (state.context) await state.context.close();
  if (state.browser?.isConnected()) await state.browser.close();
  state.page = null;
  state.context = null;
  state.browser = null;
}

export function getBrowserState() {
  return {
    active: !!state.browser?.isConnected(),
    headless: state.headless,
    url: state.page?.url() ?? null,
  };
}
