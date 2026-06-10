import { chromium } from "playwright";

(async () => {
  const browser = await chromium.launch({
    headless: false,
    args: ["--start-maximized"],
  });

  const context = await browser.newContext({
    viewport: null, // use full window
    userAgent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  });

  const page = await context.newPage();

  console.log("Navigating to YouTube...");
  await page.goto("https://www.youtube.com", { waitUntil: "domcontentloaded" });

  // Handle cookie consent if it appears
  try {
    const consent = page.locator('button:has-text("Accept all"), button:has-text("Reject all"), [aria-label*="Accept"]').first();
    await consent.click({ timeout: 4000 });
  } catch {}

  console.log("Searching for 'AI'...");
  // Try multiple selectors — YouTube layout varies
  const searchInput = page.locator('input[name="search_query"], ytd-searchbox input, input#search').first();
  await searchInput.waitFor({ state: "visible", timeout: 15000 });
  await searchInput.click();
  await searchInput.fill("artificial intelligence 2025");
  await page.keyboard.press("Enter");

  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(2000);

  console.log("Clicking first video...");
  const firstVideo = page.locator("ytd-video-renderer a#video-title").first();
  await firstVideo.waitFor({ timeout: 10000 });
  const title = await firstVideo.textContent();
  console.log(`Playing: ${title?.trim()}`);
  await firstVideo.click();

  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(3000);

  // Dismiss ads if skip button available
  try {
    const skipAd = page.locator('.ytp-skip-ad-button, button:has-text("Skip")').first();
    await skipAd.click({ timeout: 5000 });
    console.log("Skipped ad");
  } catch {}

  // Make sure video is playing
  try {
    const playBtn = page.locator('button.ytp-play-button').first();
    const ariaLabel = await playBtn.getAttribute("aria-label", { timeout: 3000 });
    if (ariaLabel?.toLowerCase().includes("play")) {
      await playBtn.click();
    }
  } catch {}

  console.log("Watching for 5 minutes — browser will stay open...");
  await page.waitForTimeout(5 * 60 * 1000); // 5 minutes

  console.log("Done watching.");
  await browser.close();
})();
