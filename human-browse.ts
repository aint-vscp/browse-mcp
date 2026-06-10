/**
 * human-browse.ts
 * Connects to your REAL browser profile (all cookies/sessions intact).
 * Supports: Microsoft Edge, Google Chrome
 * Behaves like a real human: random mouse paths, variable typing speed,
 * organic scrolling, realistic pauses — like Perplexity browser mode.
 * Screenshots taken at every decision point so AI knows what to do next.
 *
 * Usage: npx tsx human-browse.ts
 */

import { BrowserContext, Page } from "playwright";
import { chromium } from "playwright";
import * as path from "path";
import * as os from "os";
import * as fs from "fs";
import * as readline from "readline";

// Manual stealth patch injected into every page context.
// Patches navigator.webdriver + common bot-detection vectors without
// triggering the "--disable-blink-features=AutomationControlled" flag warning.
const STEALTH_SCRIPT = `
  // Hide webdriver
  Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  // Fake plugin list (real browsers have plugins)
  Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3, 4, 5] });
  // Fix languages
  Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en'] });
  // Fix permissions
  try {
    const origQuery = window.navigator.permissions.query.bind(navigator.permissions);
    window.navigator.permissions.query = (p) =>
      p.name === 'notifications'
        ? Promise.resolve({ state: Notification.permission, onchange: null })
        : origQuery(p);
  } catch(e) {}
  // Spoof chrome runtime
  if (!window.chrome) { window.chrome = { runtime: {} }; }
`;

// ── Browser registry ──────────────────────────────────────────────────────────

const BROWSERS: Record<string, { label: string; exe: string; profile: string }> = {
  edge: {
    label: "Microsoft Edge",
    exe: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    profile: path.join(os.homedir(), "AppData\\Local\\Microsoft\\Edge\\User Data"),
  },
  chrome: {
    label: "Google Chrome",
    exe: path.join(os.homedir(), "AppData\\Local\\Google\\Chrome\\Application\\chrome.exe"),
    profile: path.join(os.homedir(), "AppData\\Local\\Google\\Chrome\\User Data"),
  },
};

// ── Browser picker ────────────────────────────────────────────────────────────

async function pickBrowser(): Promise<{ label: string; exe: string; profile: string }> {
  const available = Object.entries(BROWSERS).filter(([, b]) => fs.existsSync(b.exe));
  if (available.length === 0) throw new Error("No supported browser found.");
  if (available.length === 1) {
    console.log(`🌐 Using: ${available[0][1].label}\n`);
    return available[0][1];
  }

  console.log("\n🌐 Select browser:");
  available.forEach(([, b], i) => console.log(`  [${i + 1}] ${b.label}`));

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise<string>(res => rl.question("\nChoice (default 1 = Edge): ", res));
  rl.close();

  const idx = Math.max(0, parseInt(answer.trim() || "1") - 1);
  const chosen = (available[idx] ?? available[0])[1];
  console.log(`\n✅ Using: ${chosen.label}\n`);
  return chosen;
}

// ── Screenshot directory ──────────────────────────────────────────────────────
const SHOT_DIR = "C:\\Users\\Vash\\career-ops\\screenshots";
if (!fs.existsSync(SHOT_DIR)) fs.mkdirSync(SHOT_DIR, { recursive: true });
let shotIndex = 0;

/**
 * Take a screenshot, save it, and return a text description of what's visible.
 * This is the "eyes" of the AI — it reads the page state before deciding next action.
 */
async function see(page: Page, label: string): Promise<{
  path: string;
  url: string;
  title: string;
  pageText: string;
  hasLoginForm: boolean;
  hasCaptcha: boolean;
  hasJobResults: boolean;
  hasEmailField: boolean;
  hasPasswordField: boolean;
  hasError: boolean;
}> {
  shotIndex++;
  const shotPath = path.join(SHOT_DIR, `${String(shotIndex).padStart(3, "0")}-${label.replace(/[^a-z0-9]/gi, "-")}.png`);

  await page.screenshot({ path: shotPath, fullPage: false });

  const url = page.url();
  const title = await page.title();

  // Read visible text and detect page state
  const analysis = await page.evaluate(() => {
    const body = document.body?.innerText ?? "";
    return {
      text: body.substring(0, 2000),
      hasLoginForm: !!(
        document.querySelector('input[type="email"], input[name="session_key"], #username') &&
        document.querySelector('input[type="password"], input[name="session_password"], #password')
      ),
      hasCaptcha: (
        // Only trigger on ACTUAL blocking CAPTCHA elements, not just text presence
        !!document.querySelector("iframe[src*='captcha'], .g-recaptcha, [data-sitekey]") ||
        !!document.querySelector("#captcha-internal, #recaptcha, .captcha-container") ||
        // LinkedIn specific checkpoint page
        (window.location.href.includes("/checkpoint/challenge") || window.location.href.includes("/captcha"))
      ),
      hasJobResults: !!(
        document.querySelector(".job-search-card, .job_seen_beacon, [data-job-id], .base-card") ||
        document.querySelectorAll("li.result").length > 0
      ),
      hasEmailField: !!document.querySelector('input[type="email"], input[name="session_key"], #username'),
      hasPasswordField: !!document.querySelector('input[type="password"], input[name="session_password"], #password'),
      hasError: body.toLowerCase().includes("incorrect") ||
        body.toLowerCase().includes("wrong password") ||
        body.toLowerCase().includes("account doesn") ||
        !!document.querySelector(".alert-error, .error-message, [data-test='error']"),
    };
  });

  console.log(`  📸 [${shotIndex}] ${label}`);
  console.log(`     URL: ${url.substring(0, 80)}`);
  console.log(`     Title: ${title}`);
  if (analysis.hasLoginForm) console.log("     🔐 Login form detected");
  if (analysis.hasCaptcha)   console.log("     🤖 CAPTCHA detected — pausing for human");
  if (analysis.hasJobResults) console.log("     ✅ Job results visible");
  if (analysis.hasError)     console.log("     ❌ Error on page");
  console.log(`     💾 ${shotPath}`);

  return {
    path: shotPath,
    url,
    title,
    pageText: analysis.text,
    hasLoginForm: analysis.hasLoginForm,
    hasCaptcha: analysis.hasCaptcha,
    hasJobResults: analysis.hasJobResults,
    hasEmailField: analysis.hasEmailField,
    hasPasswordField: analysis.hasPasswordField,
    hasError: analysis.hasError,
  };
}

// ── Location picker ───────────────────────────────────────────────────────────

interface JobSearch {
  label: string;
  platform: "linkedin" | "indeed" | "glassdoor" | "microsoft" | "jobstreet" | "kalibrr" | "handshake";
  url: string;
  note: string;
}

const LOCATION_CONFIGS: Record<string, JobSearch[]> = {
  sg: [
    { label: "Singapore — SWE Intern (paid)",        platform: "linkedin",    url: "https://www.linkedin.com/jobs/search/?keywords=software+engineer+intern+paid&location=Singapore&f_JT=I&f_AL=true&sortBy=DD", note: "Visa-free for PH passport (30 days)" },
    { label: "Singapore — AI/Data Intern (paid)",    platform: "linkedin",    url: "https://www.linkedin.com/jobs/search/?keywords=AI+data+intern+paid&location=Singapore&f_JT=I&f_AL=true&sortBy=DD", note: "Visa-free for PH passport (30 days)" },
    { label: "Singapore — SWE Intern (Indeed)",      platform: "indeed",      url: "https://sg.indeed.com/jobs?q=software+engineer+intern+paid&l=Singapore&jt=internship&sort=date", note: "Indeed SG listings" },
    { label: "Singapore — Tech Intern (Glassdoor)",  platform: "glassdoor",   url: "https://www.glassdoor.com/Job/singapore-software-engineer-intern-jobs-SRCH_IL.0,9_IC3235921_KO10,34.htm", note: "Glassdoor SG listings" },
    { label: "Singapore — Intern (Microsoft)",       platform: "microsoft",   url: "https://jobs.careers.microsoft.com/global/en/search?q=intern&lc=Singapore&l=en_us&pg=1&pgSz=20&o=Relevance&flt=true", note: "Microsoft Careers SG" },
  ],
  ph: [
    { label: "Philippines — OJT Software Dev (paid)", platform: "linkedin",   url: "https://www.linkedin.com/jobs/search/?keywords=OJT+software+developer+paid&location=Philippines&f_JT=I&f_AL=true&sortBy=DD", note: "Local PH OJT" },
    { label: "Philippines — IT Intern (paid)",         platform: "linkedin",   url: "https://www.linkedin.com/jobs/search/?keywords=paid+IT+intern+OJT&location=Philippines&f_JT=I&f_AL=true&sortBy=DD", note: "Metro Manila priority" },
    { label: "Philippines — OJT (Indeed)",             platform: "indeed",     url: "https://ph.indeed.com/jobs?q=OJT+software+developer&l=Metro+Manila&jt=internship&sort=date", note: "Indeed PH OJT" },
    { label: "Philippines — Intern (JobStreet)",       platform: "jobstreet",  url: "https://www.jobstreet.com.ph/jobs/it-computer-software-jobs?sortmode=ListedDate&classification=1", note: "JobStreet PH IT" },
    { label: "Philippines — Intern (Kalibrr)",         platform: "kalibrr",    url: "https://www.kalibrr.com/job-board/te/software-engineering/i/internship?sort=recent", note: "Kalibrr PH" },
  ],
  remote: [
    { label: "Remote — SWE Intern (paid)",            platform: "linkedin",   url: "https://www.linkedin.com/jobs/search/?keywords=software+engineer+intern+paid+remote&f_JT=I&f_WT=2&f_AL=true&sortBy=DD", note: "Work from home" },
    { label: "Remote — AI/Automation Intern (paid)",  platform: "linkedin",   url: "https://www.linkedin.com/jobs/search/?keywords=AI+automation+intern+paid+remote&f_JT=I&f_WT=2&f_AL=true&sortBy=DD", note: "Azure, n8n match" },
    { label: "Remote — SWE Intern (Indeed)",          platform: "indeed",     url: "https://www.indeed.com/jobs?q=software+engineer+intern+paid+remote&jt=internship&sort=date", note: "Indeed global remote" },
    { label: "Remote — Student Intern (Handshake)",   platform: "handshake",  url: "https://joinhandshake.com/stu/postings?category=internship&job_type[]=1&sort_direction=desc&sort_column=created_datetime&date_posted=last_month", note: "Student-focused" },
  ],
  uae: [
    { label: "UAE — SWE Intern (paid)",               platform: "linkedin",   url: "https://www.linkedin.com/jobs/search/?keywords=software+engineer+intern+paid&location=United+Arab+Emirates&f_JT=I&f_AL=true&sortBy=DD", note: "UAE visa on arrival for PH" },
  ],
  asean: [
    { label: "Malaysia — SWE Intern (paid)",          platform: "linkedin",   url: "https://www.linkedin.com/jobs/search/?keywords=software+engineer+intern+paid&location=Malaysia&f_JT=I&f_AL=true&sortBy=DD", note: "Visa-free for PH passport" },
    { label: "Japan — SWE Intern (paid)",             platform: "linkedin",   url: "https://www.linkedin.com/jobs/search/?keywords=software+engineering+intern+paid&location=Japan&f_JT=I&f_AL=true&sortBy=DD", note: "Visa-free since 2023 (30 days)" },
    { label: "Thailand — SWE Intern (paid)",          platform: "linkedin",   url: "https://www.linkedin.com/jobs/search/?keywords=software+engineer+intern+paid&location=Thailand&f_JT=I&f_AL=true&sortBy=DD", note: "Visa-free for PH passport" },
  ],
};

async function pickLocations(): Promise<JobSearch[]> {
  console.log("\n🌍 Where do you want to search for internships?");
  console.log("  [1] 🇸🇬 Singapore (preferred — visa-free)");
  console.log("  [2] 🇵🇭 Philippines (OJT — local)");
  console.log("  [3] 🌐 Remote (work from home)");
  console.log("  [4] 🇦🇪 UAE (visa-on-arrival)");
  console.log("  [5] 🌏 Other ASEAN + Japan (Malaysia, Thailand, Japan)");
  console.log("  [6] All of the above");

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise<string>(res => rl.question("\nChoice(s) — comma-separated (default: 1,2,3): ", res));
  rl.close();

  const raw = answer.trim() || "1,2,3";
  const keys = ["sg", "ph", "remote", "uae", "asean"];
  const chosen = raw === "6"
    ? keys.flatMap(k => LOCATION_CONFIGS[k])
    : raw.split(",").map(n => parseInt(n.trim()) - 1)
        .filter(i => i >= 0 && i < keys.length)
        .flatMap(i => LOCATION_CONFIGS[keys[i]]);

  console.log(`\n✅ Searching: ${[...new Set(chosen.map(c => c.label.split("—")[0].trim()))].join(", ")}`);
  console.log("🔒 Filter: PAID internships only\n");
  return chosen;
}

// ── Human behaviour helpers ───────────────────────────────────────────────────

/** Random number between min and max */
function rand(min: number, max: number) {
  return Math.random() * (max - min) + min;
}

/** Sleep for a random human-feeling duration */
async function humanDelay(min = 400, max = 1200) {
  await new Promise(r => setTimeout(r, rand(min, max)));
}

/** Micro pause — like a human hesitating before clicking */
async function microPause() { await humanDelay(80, 300); }

/** Type text like a human — variable speed, occasional micro-pauses */
async function humanType(page: Page, selector: string, text: string) {
  const el = page.locator(selector).first();
  await el.waitFor({ state: "visible", timeout: 15000 });
  await el.click();
  await microPause();
  // Clear first
  await page.keyboard.press("Control+a");
  await microPause();

  for (const char of text) {
    await page.keyboard.type(char, { delay: rand(60, 180) });
    // Occasionally pause mid-word like a real person
    if (Math.random() < 0.08) await humanDelay(200, 600);
  }
}

/** Move mouse in a curved path to target (not a straight teleport) */
async function humanMouseMove(page: Page, x: number, y: number) {
  const steps = Math.floor(rand(8, 18));
  const startX = rand(200, 900);
  const startY = rand(200, 600);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    // Bezier-ish curve with slight noise
    const cx = startX + (x - startX) * t + Math.sin(t * Math.PI) * rand(-30, 30);
    const cy = startY + (y - startY) * t + Math.cos(t * Math.PI) * rand(-20, 20);
    await page.mouse.move(cx, cy);
    await new Promise(r => setTimeout(r, rand(8, 25)));
  }
}

/** Human-like click — move to element, slight jitter, then click */
async function humanClick(page: Page, selector: string) {
  const el = page.locator(selector).first();
  await el.waitFor({ state: "visible", timeout: 15000 });
  const box = await el.boundingBox();
  if (box) {
    // Click slightly off-center (humans don't click dead-center)
    const tx = box.x + box.width * rand(0.3, 0.7);
    const ty = box.y + box.height * rand(0.3, 0.7);
    await humanMouseMove(page, tx, ty);
    await microPause();
    await page.mouse.click(tx, ty);
  } else {
    await el.click();
  }
}

/** Human-like scroll — organic, variable speed */
async function humanScroll(page: Page, amount = 400) {
  const steps = Math.floor(rand(3, 8));
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, amount / steps + rand(-20, 20));
    await humanDelay(80, 250);
  }
}

/** Read the page like a human (scroll through it naturally) */
async function humanRead(page: Page, durationMs = 3000) {
  const end = Date.now() + durationMs;
  while (Date.now() < end) {
    await humanScroll(page, rand(200, 500));
    await humanDelay(800, 2000);
    // Occasionally scroll back up a little
    if (Math.random() < 0.2) {
      await humanScroll(page, -rand(100, 200));
      await humanDelay(500, 1000);
    }
  }
}

// ── Main ──────────────────────────────────────────────────────────────────────

(async () => {
  // Pick browser — defaults to Edge
  const browser = await pickBrowser();

  // Kill ALL running instances of chosen browser, wait until fully gone
  const procName = browser.exe.includes("msedge") ? "msedge" : "chrome";
  try {
    const { execSync } = await import("child_process");
    for (let attempt = 0; attempt < 5; attempt++) {
      const procs = execSync(`tasklist /FI "IMAGENAME eq ${procName}.exe" /NH 2>nul`, { encoding: "utf-8" });
      if (!procs.toLowerCase().includes(procName)) break;
      console.log(`⚠️  Killing ${browser.label} (attempt ${attempt + 1})...`);
      execSync(`taskkill /F /IM ${procName}.exe /T 2>nul`, { stdio: "ignore" });
      await new Promise(r => setTimeout(r, 2000));
    }
    // Final wait to let OS release profile lock
    await new Promise(r => setTimeout(r, 1500));
  } catch {}

  console.log(`🚀 Launching ${browser.label} with your real profile (all sessions intact)...`);

  const context: BrowserContext = await chromium.launchPersistentContext(browser.profile, {
    executablePath: browser.exe,
    headless: false,
    // ignoreDefaultArgs removes Playwright's --enable-automation flag
    // which is the ROOT CAUSE of the "controlled by automated test software" banner
    ignoreDefaultArgs: ["--enable-automation", "--no-sandbox"],
    args: [
      "--start-maximized",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-infobars",                  // removes the info banner
      "--disable-notifications",
      "--disable-popup-blocking",
    ],
    viewport: null,
    userAgent: browser.exe.includes("msedge")
      ? "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 Edg/124.0.0.0"
      : "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    locale: "en-PH",
    timezoneId: "Asia/Manila",
    bypassCSP: false,
  });

  // Inject stealth patches into every new page before any script runs
  await context.addInitScript(STEALTH_SCRIPT);

  const pages = context.pages();
  const page = pages.length > 0 ? pages[0] : await context.newPage();

  console.log(`✅ ${browser.label} launched with real profile\n`);

  // Pick locations after browser is ready (visible so user can see)
  const locationSearches = await pickLocations();
  console.log("📋 Starting internship search (PAID only)...\n");

  const results: any[] = [];
  const CREDS_FILE = "C:\\Users\\Vash\\career-ops\\credentials.json";
  const creds = fs.existsSync(CREDS_FILE) ? JSON.parse(fs.readFileSync(CREDS_FILE, "utf-8")) : {};

  // ── Google sign-in helper (used by Indeed, Glassdoor, Handshake) ─────────────
  async function googleSignIn(page: Page) {
    const email = creds?.google?.email ?? "";
    const pass  = creds?.google?.password ?? "";
    if (!email || !pass) { console.log("  ⚠️  No Google credentials in credentials.json"); return; }
    try {
      // Handle Google sign-in popup or redirect
      await page.waitForSelector('input[type="email"]', { timeout: 8000 });
      await humanType(page, 'input[type="email"]', email);
      await humanDelay(400, 800);
      await page.keyboard.press("Enter");
      await humanDelay(1500, 2500);
      await page.waitForSelector('input[type="password"]', { timeout: 8000 });
      await humanType(page, 'input[type="password"]', pass);
      await humanDelay(400, 800);
      await page.keyboard.press("Enter");
      await humanDelay(3000, 5000);
      console.log("  ✅ Google sign-in submitted");
    } catch (e: any) { console.log(`  ⚠️  Google sign-in error: ${e.message?.split("\n")[0]}`); }
  }

  // ── LinkedIn login helper ─────────────────────────────────────────────────────
  async function ensureLinkedInLogin(page: Page) {
    const url = page.url();
    if (!url.includes("/login") && !url.includes("/checkpoint")) return;
    const email = creds?.linkedin?.email ?? creds?.google?.email ?? "";
    const pass  = creds?.linkedin?.password ?? creds?.google?.password ?? "";
    if (!email || !pass) { console.log("  ⚠️  No LinkedIn credentials — skipping login"); return; }
    console.log("  🔐 LinkedIn login wall — logging in automatically...");
    await humanType(page, '#username, input[name="session_key"]', email);
    await humanDelay(500, 900);
    await humanType(page, '#password, input[name="session_password"]', pass);
    await humanDelay(400, 700);
    await page.keyboard.press("Enter");
    await page.waitForURL(u => !u.includes("/login") && !u.includes("/checkpoint"), { timeout: 30000 }).catch(() => {});
    console.log("  ✅ LinkedIn login done");
    await humanDelay(1500, 2500);
  }

  // ── Per-platform scraper ──────────────────────────────────────────────────────
  async function scrapeLinkedIn(page: Page, search: JobSearch): Promise<any[]> {
    await page.goto(search.url, { waitUntil: "domcontentloaded", timeout: 25000 });
    await humanDelay(2000, 3500);
    await ensureLinkedInLogin(page);
    await humanDelay(1000, 2000);
    await page.goto(search.url, { waitUntil: "domcontentloaded", timeout: 25000 });
    await humanDelay(2000, 3000);
    await humanScroll(page, 600);
    await humanDelay(800, 1500);
    await humanScroll(page, 600);
    await humanDelay(600, 1200);
    await see(page, `li-${search.label.replace(/[^a-z0-9]/gi, "-")}`);
    return page.evaluate(() => {
      let cards = Array.from(document.querySelectorAll("li.jobs-search-results__list-item, .job-card-container, [data-occludable-job-id]"));
      if (!cards.length) cards = Array.from(document.querySelectorAll(".job-search-card, .base-card, [data-job-id]"));
      return cards.slice(0, 12).map((c: any) => ({
        title:   (c.querySelector(".job-card-list__title, .job-card-container__link strong, .base-search-card__title")?.textContent ?? "").trim(),
        company: (c.querySelector(".job-card-container__company-name, .artdeco-entity-lockup__subtitle span, .base-search-card__subtitle")?.textContent ?? "—").trim(),
        location:(c.querySelector(".job-card-container__metadata-item, .job-search-card__location")?.textContent ?? "—").trim(),
        link:    c.querySelector("a.job-card-list__title--link, a.job-card-container__link, a.base-card__full-link, a")?.href ?? "",
        posted:  c.querySelector("time")?.textContent?.trim() ?? "",
      }));
    });
  }

  async function scrapeIndeed(page: Page, search: JobSearch): Promise<any[]> {
    await page.goto(search.url, { waitUntil: "domcontentloaded", timeout: 25000 });
    await humanDelay(2000, 3500);
    const v = await see(page, `indeed-${search.label.replace(/[^a-z0-9]/gi, "-")}`);
    // Handle "Sign in" prompt
    if (v.url.includes("signin") || v.url.includes("account/login")) {
      const googleBtn = page.locator('button:has-text("Continue with Google"), a:has-text("Continue with Google")').first();
      if (await googleBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
        console.log("  🔐 Indeed login via Google...");
        const [popup] = await Promise.all([
          page.context().waitForEvent("page", { timeout: 8000 }).catch(() => null),
          googleBtn.click(),
        ]);
        if (popup) { await popup.waitForLoadState("domcontentloaded"); await googleSignIn(popup); }
        else await googleSignIn(page);
        await humanDelay(2000, 3000);
        await page.goto(search.url, { waitUntil: "domcontentloaded", timeout: 25000 });
        await humanDelay(2000, 3000);
      }
    }
    if (v.hasCaptcha) { console.log("  🤖 Indeed CAPTCHA — waiting 30s..."); await humanDelay(30000, 30001); }
    await humanScroll(page, 500); await humanDelay(800, 1500);
    const base = new URL(search.url).origin;
    return page.evaluate((base) =>
      Array.from(document.querySelectorAll(".job_seen_beacon, .slider_container .tapItem")).slice(0, 12).map((c: any) => ({
        title:   c.querySelector("h2.jobTitle span, .jobTitle")?.textContent?.trim() ?? "",
        company: c.querySelector(".companyName, .css-63koeb")?.textContent?.trim() ?? "—",
        location:c.querySelector(".companyLocation, .css-1p0sjhy")?.textContent?.trim() ?? "—",
        link:    (() => { const a = c.querySelector("h2.jobTitle a, a.jcs-JobTitle"); return a ? base + a.getAttribute("href") : ""; })(),
        posted:  c.querySelector(".date, .new")?.textContent?.trim() ?? "",
      })), base);
  }

  async function scrapeGlassdoor(page: Page, search: JobSearch): Promise<any[]> {
    await page.goto(search.url, { waitUntil: "domcontentloaded", timeout: 30000 });
    await humanDelay(2000, 3500);
    const v = await see(page, `gd-${search.label.replace(/[^a-z0-9]/gi, "-")}`);
    // Glassdoor often shows a sign-in modal
    const signInModal = page.locator('[data-test="sign-in-google-btn"], button:has-text("Continue with Google")').first();
    if (await signInModal.isVisible({ timeout: 3000 }).catch(() => false)) {
      console.log("  🔐 Glassdoor login via Google...");
      const [popup] = await Promise.all([
        page.context().waitForEvent("page", { timeout: 8000 }).catch(() => null),
        signInModal.click(),
      ]);
      if (popup) { await popup.waitForLoadState("domcontentloaded"); await googleSignIn(popup); }
      await humanDelay(2000, 3000);
    }
    await humanScroll(page, 500); await humanDelay(800, 1500);
    return page.evaluate(() =>
      Array.from(document.querySelectorAll("li[data-test='jobListing'], article.JobCard")).slice(0, 12).map((c: any) => ({
        title:   c.querySelector("[data-test='job-title'], .JobCard_jobTitle__GLyJ1")?.textContent?.trim() ?? "",
        company: c.querySelector("[data-test='employer-name'], .EmployerProfile_profileContainer__d5rMb")?.textContent?.trim() ?? "—",
        location:c.querySelector("[data-test='emp-location'], .JobCard_location__Ds1fM")?.textContent?.trim() ?? "—",
        link:    (() => { const a = c.querySelector("a[data-test='job-title'], a.JobCard_jobTitle__GLyJ1"); if (!a) return ""; const href = a.getAttribute("href") ?? ""; return href.startsWith("http") ? href : "https://www.glassdoor.com" + href; })(),
        posted:  c.querySelector(".listing-age, .JobCard_listingAge__KJMkN")?.textContent?.trim() ?? "",
      }))
    );
  }

  async function scrapeMicrosoft(page: Page, search: JobSearch): Promise<any[]> {
    await page.goto(search.url, { waitUntil: "domcontentloaded", timeout: 30000 });
    await humanDelay(3000, 5000);
    await see(page, `msft-${search.label.replace(/[^a-z0-9]/gi, "-")}`);
    await humanScroll(page, 600); await humanDelay(1000, 2000);
    return page.evaluate(() =>
      Array.from(document.querySelectorAll(".ms-List-cell, [class*='JobCard'], [class*='job-item'], [class*='jobCard']")).slice(0, 12).map((c: any) => ({
        title:   c.querySelector("h2, h3, [class*='title'], [class*='jobTitle']")?.textContent?.trim() ?? "",
        company: "Microsoft",
        location:c.querySelector("[class*='location'], [class*='Location']")?.textContent?.trim() ?? "—",
        link:    (() => { const a = c.querySelector("a"); return a ? (a.href.startsWith("http") ? a.href : "https://jobs.careers.microsoft.com" + a.getAttribute("href")) : ""; })(),
        posted:  "",
      }))
    );
  }

  async function scrapeJobStreet(page: Page, search: JobSearch): Promise<any[]> {
    await page.goto(search.url, { waitUntil: "domcontentloaded", timeout: 25000 });
    await humanDelay(2000, 3500);
    await see(page, `js-${search.label.replace(/[^a-z0-9]/gi, "-")}`);
    await humanScroll(page, 500); await humanDelay(800, 1500);
    return page.evaluate(() =>
      Array.from(document.querySelectorAll("article[data-job-id], [data-automation='normalJob']")).slice(0, 12).map((c: any) => ({
        title:   c.querySelector("[data-automation='jobTitle']")?.textContent?.trim() ?? "",
        company: c.querySelector("[data-automation='jobCompany']")?.textContent?.trim() ?? "—",
        location:c.querySelector("[data-automation='jobLocation']")?.textContent?.trim() ?? "Philippines",
        link:    (() => { const a = c.querySelector("a"); return a ? (a.href.startsWith("http") ? a.href : "https://www.jobstreet.com.ph" + a.getAttribute("href")) : ""; })(),
        posted:  c.querySelector("[data-automation='jobListingDate']")?.textContent?.trim() ?? "",
      }))
    );
  }

  async function scrapeKalibrr(page: Page, search: JobSearch): Promise<any[]> {
    await page.goto(search.url, { waitUntil: "domcontentloaded", timeout: 25000 });
    await humanDelay(2000, 3000);
    await see(page, `kal-${search.label.replace(/[^a-z0-9]/gi, "-")}`);
    await humanScroll(page, 500); await humanDelay(800, 1500);
    return page.evaluate(() =>
      Array.from(document.querySelectorAll(".k-job-card, [class*='JobCard']")).slice(0, 12).map((c: any) => ({
        title:   c.querySelector("h2, h3, [class*='title']")?.textContent?.trim() ?? "",
        company: c.querySelector("[class*='company'], [class*='Company']")?.textContent?.trim() ?? "—",
        location:c.querySelector("[class*='location'], [class*='Location']")?.textContent?.trim() ?? "Philippines",
        link:    (c.querySelector("a") as HTMLAnchorElement)?.href ?? "",
        posted:  "",
      }))
    );
  }

  async function scrapeHandshake(page: Page, search: JobSearch): Promise<any[]> {
    await page.goto(search.url, { waitUntil: "domcontentloaded", timeout: 30000 });
    await humanDelay(2500, 4000);
    const v = await see(page, `hs-${search.label.replace(/[^a-z0-9]/gi, "-")}`);
    if (v.hasLoginForm || v.url.includes("login") || v.url.includes("sign_in")) {
      console.log("  🔐 Handshake login via Google...");
      const googleBtn = page.locator('a:has-text("Sign in with Google"), button:has-text("Google")').first();
      if (await googleBtn.isVisible({ timeout: 4000 }).catch(() => false)) {
        const [popup] = await Promise.all([
          page.context().waitForEvent("page", { timeout: 8000 }).catch(() => null),
          googleBtn.click(),
        ]);
        if (popup) { await popup.waitForLoadState("domcontentloaded"); await googleSignIn(popup); }
        await humanDelay(3000, 5000);
        await page.goto(search.url, { waitUntil: "domcontentloaded", timeout: 25000 });
        await humanDelay(2000, 3000);
      }
    }
    await humanScroll(page, 500); await humanDelay(800, 1500);
    return page.evaluate(() =>
      Array.from(document.querySelectorAll("[data-hook='posting-row'], [class*='PostingRow'], article")).slice(0, 12).map((c: any) => ({
        title:   c.querySelector("h3, [class*='title'], [data-hook='posting-name']")?.textContent?.trim() ?? "",
        company: c.querySelector("[class*='employer'], [data-hook='posting-employer-name']")?.textContent?.trim() ?? "—",
        location:c.querySelector("[class*='location'], [data-hook='posting-location']")?.textContent?.trim() ?? "—",
        link:    (() => { const a = c.querySelector("a"); return a ? (a.href.startsWith("http") ? a.href : "https://joinhandshake.com" + a.getAttribute("href")) : ""; })(),
        posted:  "",
      }))
    );
  }

  // ── Run all searches ──────────────────────────────────────────────────────────
  for (const search of locationSearches) {
    console.log(`\n🔍 [${search.platform.toUpperCase()}] ${search.label}`);
    console.log(`   📌 ${search.note}`);
    try {
      await humanDelay(600, 1500);
      let jobs: any[] = [];
      switch (search.platform) {
        case "linkedin":   jobs = await scrapeLinkedIn(page, search);   break;
        case "indeed":     jobs = await scrapeIndeed(page, search);     break;
        case "glassdoor":  jobs = await scrapeGlassdoor(page, search);  break;
        case "microsoft":  jobs = await scrapeMicrosoft(page, search);  break;
        case "jobstreet":  jobs = await scrapeJobStreet(page, search);  break;
        case "kalibrr":    jobs = await scrapeKalibrr(page, search);    break;
        case "handshake":  jobs = await scrapeHandshake(page, search);  break;
      }
      const valid = jobs.filter((j: any) => j.title && j.link);
      results.push(...valid.map((j: any) => ({ ...j, category: search.label, platform: search.platform })));
      console.log(`  ✅ Extracted ${valid.length} listings`);
    } catch (e: any) {
      console.log(`  ⚠️  ${e.message?.split("\n")[0]}`);
      try { await see(page, `error-${search.platform}`); } catch {}
    }
    await humanDelay(2000, 4000);
  }

  // ── Deduplicate & Save ──────────────────────────────────────────────────────

  const seen = new Set<string>();
  const unique = results.filter(j => {
    if (!j.link || seen.has(j.link)) return false;
    seen.add(j.link);
    return true;
  });

  console.log(`\n✅ Total unique: ${unique.length}`);

  const platforms = [...new Set(unique.map((j: any) => j.platform ?? "linkedin"))].join(", ");
  const regions   = [...new Set(locationSearches.map(l => l.label.split("—")[0].trim()))].join(", ");
  const md = [
    `# Paid Internship Hunt — Vash C. Puno`,
    `> PUP Manila | 200-hour OJT | June 2026 | **Paid only**`,
    `> Regions: ${regions}`,
    `> Platforms: ${platforms}`,
    `> Scraped with real ${browser.label} | ${new Date().toLocaleString("en-PH")}`,
    "",
    `## ${unique.length} Listings Found`,
    "",
    ...unique.map((j, i) =>
      `### ${i + 1}. [${j.title}](${j.link})\n- **Company:** ${j.company}\n- **Location:** ${j.location}\n- **Category:** ${j.category}\n- **Platform:** ${j.platform ?? "linkedin"}\n- **Posted:** ${j.posted || "—"}`
    )
  ].join("\n\n");

  const outPath = "C:\\Users\\Vash\\career-ops\\internship-results-v2.md";
  fs.writeFileSync(outPath, md, "utf-8");
  console.log(`\n📄 Saved to: ${outPath}`);

  console.log("\n🎯 Top listings:\n");
  unique.slice(0, 20).forEach((j, i) => {
    console.log(`${i + 1}. [${(j.platform ?? "linkedin").toUpperCase()}] ${j.title} @ ${j.company}`);
    console.log(`   📍 ${j.location}  |  🕐 ${j.posted || "—"}`);
    console.log(`   🔗 ${j.link}\n`);
  });

  console.log("\n✨ Browser left open for your review. Close it manually when done.");
})();
