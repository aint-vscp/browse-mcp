/**
 * auto-apply.ts
 * Reads internship listings from career-ops/internship-results-v2.md,
 * opens each LinkedIn job, clicks "Easy Apply", fills the form, and submits.
 * Skips non-Easy-Apply jobs and logs them separately for manual review.
 *
 * Tracks every action in career-ops/applications-log.json
 * Stops after MAX_APPLY successful applications.
 *
 * Usage: npx tsx auto-apply.ts
 */

import { BrowserContext, Page } from "playwright";
import { chromium } from "playwright";
import * as path from "path";
import * as os from "os";
import * as fs from "fs";
import * as readline from "readline";

const STEALTH_SCRIPT = `
  Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3, 4, 5] });
  Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en'] });
  try {
    const origQuery = window.navigator.permissions.query.bind(navigator.permissions);
    window.navigator.permissions.query = (p) =>
      p.name === 'notifications'
        ? Promise.resolve({ state: Notification.permission, onchange: null })
        : origQuery(p);
  } catch(e) {}
  if (!window.chrome) { window.chrome = { runtime: {} }; }
`;

// ── Config ────────────────────────────────────────────────────────────────────

const MAX_APPLY = 100;
const CAREER_OPS = "C:\\Users\\Vash\\career-ops";
const RESULTS_FILE = path.join(CAREER_OPS, "internship-results-v2.md");
const LOG_FILE = path.join(CAREER_OPS, "applications-log.json");
const SHOT_DIR = path.join(CAREER_OPS, "screenshots", "apply");

// Load credentials from career-ops/credentials.json (never committed)
const CREDS_FILE = path.join(CAREER_OPS, "credentials.json");
const CREDS = fs.existsSync(CREDS_FILE) ? JSON.parse(fs.readFileSync(CREDS_FILE, "utf-8")) : {};

const PROFILE = {
  firstName:  "Vash",
  lastName:   "Puno",
  fullName:   "Vash C. Puno",
  email:      "vscpdev@gmail.com",
  phone:      "",
  linkedin:   "https://www.linkedin.com/in/vash-puno/",
  github:     "https://github.com/aint-vscp",
  portfolio:  "https://vscp.dev",
  school:     "Polytechnic University of the Philippines",
  degree:     "Bachelor of Science in Computer Science",
  resumePath: path.join(CAREER_OPS, "output", "resumes", "vash-puno-swe-v3.docx"),
};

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

async function pickBrowser() {
  const available = Object.entries(BROWSERS).filter(([, b]) => fs.existsSync(b.exe));
  if (available.length === 0) throw new Error("No supported browser found.");
  if (available.length === 1) { console.log(`🌐 Using: ${available[0][1].label}\n`); return available[0][1]; }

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

// ── Helpers ───────────────────────────────────────────────────────────────────

function rand(min: number, max: number) { return Math.random() * (max - min) + min; }
async function delay(min = 400, max = 1200) { await new Promise(r => setTimeout(r, rand(min, max))); }
const normalizeQuotes = (s: string) => s.replace(/[\u2018\u2019\u201A\u201B\u2032\u2035]/g, "'").replace(/[\u201C\u201D\u201E\u201F\u2033\u2036]/g, '"');

async function humanType(page: Page, selector: string, text: string) {
  const el = page.locator(selector).first();
  await el.waitFor({ state: "visible", timeout: 10000 });
  await el.click();
  await delay(100, 300);
  await page.keyboard.press("Control+a");
  await delay(80, 200);
  for (const char of text) {
    await page.keyboard.type(char, { delay: rand(50, 150) });
    if (Math.random() < 0.06) await delay(150, 400);
  }
}

let shotIndex = 0;
if (!fs.existsSync(SHOT_DIR)) fs.mkdirSync(SHOT_DIR, { recursive: true });

async function snap(page: Page, label: string) {
  shotIndex++;
  const p = path.join(SHOT_DIR, `${String(shotIndex).padStart(3, "0")}-${label.replace(/[^a-z0-9]/gi, "-")}.png`);
  await page.screenshot({ path: p });
  return p;
}

// ── Parse job links from results markdown ─────────────────────────────────────

function parseResultsMd(filePath: string): { title: string; company: string; link: string; category: string; platform: string }[] {
  if (!fs.existsSync(filePath)) {
    console.error(`❌ Results file not found: ${filePath}`);
    console.error("   Run human-browse.ts first to generate it.");
    process.exit(1);
  }
  const text = fs.readFileSync(filePath, "utf-8");
  const jobs: { title: string; company: string; link: string; category: string; platform: string }[] = [];
  const sections = text.split(/^### \d+\./m).slice(1);
  for (const s of sections) {
    const titleMatch   = s.match(/^\s*\[(.+?)\]\((https?[^\)]+)\)/);
    const companyMatch = s.match(/\*\*Company:\*\*\s*(.+)/);
    const categoryMatch= s.match(/\*\*Category:\*\*\s*(.+)/);
    const platformMatch= s.match(/\*\*Platform:\*\*\s*(.+)/);
    if (titleMatch) {
      const url = titleMatch[2].trim();
      jobs.push({
        title:    titleMatch[1].trim(),
        link:     url,
        company:  companyMatch?.[1]?.trim() ?? "—",
        category: categoryMatch?.[1]?.trim() ?? "Unknown",
        platform: platformMatch?.[1]?.trim() ?? detectPlatform(url),
      });
    }
  }
  return jobs;
}

// ── Application log ────────────────────────────────────────────────────────────

interface AppLog {
  appliedAt: string;
  title: string;
  company: string;
  category: string;
  link: string;
  status: "applied" | "skipped-no-easy-apply" | "skipped-already-applied" | "failed" | "manual-required" | "external-apply";
  note?: string;
}

function loadLog(): AppLog[] {
  if (fs.existsSync(LOG_FILE)) {
    try { return JSON.parse(fs.readFileSync(LOG_FILE, "utf-8")); } catch {}
  }
  return [];
}

function saveLog(log: AppLog[]) {
  fs.writeFileSync(LOG_FILE, JSON.stringify(log, null, 2), "utf-8");
}

// ── Platform detection ────────────────────────────────────────────────────────

function detectPlatform(url: string): string {
  if (url.includes("linkedin.com"))              return "linkedin";
  if (url.includes("indeed.com"))                return "indeed";
  if (url.includes("glassdoor.com"))             return "glassdoor";
  if (url.includes("careers.microsoft.com") || url.includes("jobs.careers.microsoft.com")) return "microsoft";
  if (url.includes("jobstreet.com"))             return "jobstreet";
  if (url.includes("kalibrr.com"))               return "kalibrr";
  if (url.includes("joinhandshake.com"))         return "handshake";
  return "external";
}

// ── Google OAuth sign-in (popup or redirect) ─────────────────────────────────

async function googleSignIn(page: Page) {
  const email = CREDS?.google?.email ?? "";
  const pass  = CREDS?.google?.password ?? "";
  if (!email || !pass) return;
  try {
    await page.waitForSelector('input[type="email"]', { timeout: 8000 });
    await page.fill('input[type="email"]', email);
    await delay(400, 700);
    await page.keyboard.press("Enter");
    await delay(1500, 2500);
    await page.waitForSelector('input[type="password"]', { timeout: 8000 });
    await page.fill('input[type="password"]', pass);
    await delay(400, 700);
    await page.keyboard.press("Enter");
    await delay(3000, 5000);
    console.log("    ✅ Google sign-in submitted");
  } catch (e: any) {
    console.log(`    ⚠️  Google sign-in: ${e.message?.split("\n")[0]}`);
  }
}

// ── Platform login checks & auto-login ───────────────────────────────────────

async function ensureLoggedIn(page: Page, platform: string): Promise<boolean> {
  const url = page.url();
  const needsLogin = url.includes("/login") || url.includes("/signin") || url.includes("/sign_in") ||
    url.includes("/auth") || url.includes("/checkpoint") || url.includes("account/login");

  if (!needsLogin) return true;
  console.log(`  🔐 Login required on ${platform} — logging in automatically...`);

  if (platform === "linkedin") {
    const email = CREDS?.linkedin?.email ?? CREDS?.google?.email ?? "";
    const pass  = CREDS?.linkedin?.password ?? CREDS?.google?.password ?? "";
    if (!email || !pass) return false;
    await page.fill('#username, input[name="session_key"]', email).catch(() => {});
    await delay(400, 700);
    await page.fill('#password, input[name="session_password"]', pass).catch(() => {});
    await delay(300, 600);
    await page.keyboard.press("Enter");
    await page.waitForURL(u => !u.includes("/login") && !u.includes("/checkpoint"), { timeout: 30000 }).catch(() => {});
    console.log("    ✅ LinkedIn login done");
    return true;
  }

  // Google-based login (Indeed, Glassdoor, Handshake, Microsoft)
  const googleBtn = page.locator([
    'button:has-text("Continue with Google")',
    'a:has-text("Continue with Google")',
    'button:has-text("Sign in with Google")',
    '[data-provider="google"]',
    'button[aria-label*="Google"]',
  ].join(", ")).first();

  if (await googleBtn.isVisible({ timeout: 4000 }).catch(() => false)) {
    const [popup] = await Promise.all([
      page.context().waitForEvent("page", { timeout: 8000 }).catch(() => null),
      googleBtn.click(),
    ]);
    if (popup) {
      await popup.waitForLoadState("domcontentloaded").catch(() => {});
      await googleSignIn(popup);
      await delay(2000, 3000);
    } else {
      await googleSignIn(page);
    }
    await delay(2000, 3000);
    return true;
  }

  // Microsoft account login
  if (platform === "microsoft") {
    const email = CREDS?.microsoft?.email ?? CREDS?.google?.email ?? "";
    const pass  = CREDS?.microsoft?.password ?? CREDS?.google?.password ?? "";
    if (!email || !pass) return false;
    await page.fill('input[type="email"], input[name="loginfmt"]', email).catch(() => {});
    await delay(400, 700);
    await page.keyboard.press("Enter");
    await delay(1500, 2500);
    await page.fill('input[type="password"], input[name="passwd"]', pass).catch(() => {});
    await delay(400, 700);
    await page.keyboard.press("Enter");
    await delay(3000, 5000);
    // Skip "Stay signed in?" prompt
    const stayBtn = page.locator('input[id="idBtn_Back"], button:has-text("No")').first();
    if (await stayBtn.isVisible({ timeout: 3000 }).catch(() => false)) await stayBtn.click();
    await delay(2000, 3000);
    console.log("    ✅ Microsoft login done");
    return true;
  }

  return false;
}

// ── Indeed apply handler ──────────────────────────────────────────────────────

async function applyIndeed(
  page: Page,
  job: { title: string; company: string; link: string }
): Promise<{ result: "applied" | "failed" | "no-easy-apply"; note: string }> {
  try {
    await page.goto(job.link, { waitUntil: "domcontentloaded", timeout: 30000 });
    await delay(2500, 4000);

    const url = page.url();
    if (url.includes("/login") || url.includes("/account/login")) {
      await ensureLoggedIn(page, "indeed");
      await page.goto(job.link, { waitUntil: "domcontentloaded", timeout: 30000 });
      await delay(2000, 3000);
    }

    await snap(page, `indeed-${job.title.substring(0, 20).replace(/[^a-z0-9]/gi, "-")}`);

    // Look for "Apply Now" / "Indeed Quick Apply" button
    const applyBtn = page.locator([
      'button:has-text("Apply now")',
      'button:has-text("Apply on company site")',
      '#indeedApplyButton',
      '.ia-IndeedApplyButton',
      'button[data-testid="applyButton"]',
      'a:has-text("Apply now")',
    ].join(", ")).first();

    if (!await applyBtn.isVisible({ timeout: 8000 }).catch(() => false)) {
      return { result: "no-easy-apply", note: "No Indeed apply button found" };
    }

    const btnText = (await applyBtn.textContent() ?? "").trim().toLowerCase();
    const isExternal = btnText.includes("company site");

    if (isExternal) {
      // Opens company site in new tab — handle with external ATS filler
      const [newPage] = await Promise.all([
        page.context().waitForEvent("page", { timeout: 10000 }).catch(() => null),
        applyBtn.click(),
      ]);
      const targetPage = newPage ?? page;
      if (newPage) await newPage.waitForLoadState("domcontentloaded").catch(() => {});
      await delay(2000, 3000);
      const extUrl = targetPage.url();
      console.log(`    🌐 Company site: ${extUrl.substring(0, 70)}`);
      const res = await applyExternal(targetPage, extUrl, job);
      if (newPage) await newPage.close().catch(() => {});
      return { result: res.result, note: `indeed-external → ${res.note}` };
    }

    // Indeed Quick Apply — click button to open modal
    await applyBtn.click();
    await delay(2000, 3500);
    await snap(page, "indeed-modal");

    // Fill the Indeed Quick Apply form (multi-step)
    const MAX_STEPS = 8;
    for (let step = 1; step <= MAX_STEPS; step++) {
      await fillFormFields(page);
      await delay(600, 1200);

      // Resume upload
      const fileInput = page.locator('input[type="file"]').first();
      if (await fileInput.isVisible({ timeout: 2000 }).catch(() => false) && fs.existsSync(PROFILE.resumePath)) {
        await fileInput.setInputFiles(PROFILE.resumePath);
        await delay(1500, 2500);
      }

      // Indeed-specific: "Continue" button
      const continueBtn = page.locator([
        'button:has-text("Continue")',
        'button:has-text("Next")',
        'button[data-testid="continue-button"]',
      ].join(", ")).first();
      const submitBtn = page.locator([
        'button:has-text("Submit your application")',
        'button:has-text("Submit application")',
        'button[data-testid="submit-application-button"]',
      ].join(", ")).first();

      if (await submitBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
        console.log("    ✅ Submitting Indeed application...");
        await submitBtn.click();
        await delay(2500, 4000);
        await snap(page, "indeed-submitted");
        return { result: "applied", note: `indeed quick-apply — ${step} steps` };
      } else if (await continueBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
        await continueBtn.click();
        await delay(1500, 2500);
      } else {
        return { result: "failed", note: `indeed — no continue/submit at step ${step}` };
      }
    }
    return { result: "failed", note: "indeed — exceeded max steps" };
  } catch (e: any) {
    await snap(page, "indeed-error").catch(() => {});
    return { result: "failed", note: `indeed error: ${e.message?.split("\n")[0]}` };
  }
}

// ── Microsoft Careers apply handler ──────────────────────────────────────────

async function applyMicrosoft(
  page: Page,
  job: { title: string; company: string; link: string }
): Promise<{ result: "applied" | "failed" | "no-easy-apply"; note: string }> {
  try {
    await page.goto(job.link, { waitUntil: "domcontentloaded", timeout: 30000 });
    await delay(3000, 5000);
    await snap(page, `msft-${job.title.substring(0, 20).replace(/[^a-z0-9]/gi, "-")}`);

    if (page.url().includes("/login") || page.url().includes("login.microsoft")) {
      await ensureLoggedIn(page, "microsoft");
      await page.goto(job.link, { waitUntil: "domcontentloaded", timeout: 30000 });
      await delay(3000, 5000);
    }

    const applyBtn = page.locator([
      'a:has-text("Apply")',
      'button:has-text("Apply")',
      'a[class*="apply"]',
      'button[class*="apply"]',
    ].join(", ")).first();

    if (!await applyBtn.isVisible({ timeout: 8000 }).catch(() => false)) {
      return { result: "no-easy-apply", note: "No Microsoft Careers apply button found" };
    }

    // Microsoft Careers opens a Workday form — possibly in new tab
    const [newPage] = await Promise.all([
      page.context().waitForEvent("page", { timeout: 10000 }).catch(() => null),
      applyBtn.click(),
    ]);
    const targetPage = newPage ?? page;
    if (newPage) await newPage.waitForLoadState("domcontentloaded").catch(() => {});
    await delay(3000, 5000);

    const applyUrl = targetPage.url();
    console.log(`    🌐 Workday: ${applyUrl.substring(0, 70)}`);

    if (applyUrl.includes("workday") || applyUrl.includes("myworkdayjobs")) {
      const res = await applyWorkday(targetPage, job);
      if (newPage) await newPage.close().catch(() => {});
      return { result: res.result, note: `microsoft → ${res.note}` };
    }

    // Fallback: generic ATS filler
    const res = await applyExternal(targetPage, applyUrl, job);
    if (newPage) await newPage.close().catch(() => {});
    return { result: res.result, note: `microsoft → ${res.note}` };
  } catch (e: any) {
    await snap(page, "msft-error").catch(() => {});
    return { result: "failed", note: `microsoft error: ${e.message?.split("\n")[0]}` };
  }
}

// ── Glassdoor apply handler ───────────────────────────────────────────────────

async function applyGlassdoor(
  page: Page,
  job: { title: string; company: string; link: string }
): Promise<{ result: "applied" | "failed" | "no-easy-apply"; note: string }> {
  try {
    await page.goto(job.link, { waitUntil: "domcontentloaded", timeout: 30000 });
    await delay(2500, 4000);
    await snap(page, `gd-${job.title.substring(0, 20).replace(/[^a-z0-9]/gi, "-")}`);

    // Glassdoor login modal
    const signInBtn = page.locator('[data-test="sign-in-google-btn"], button:has-text("Continue with Google")').first();
    if (await signInBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
      const [popup] = await Promise.all([
        page.context().waitForEvent("page", { timeout: 8000 }).catch(() => null),
        signInBtn.click(),
      ]);
      if (popup) { await popup.waitForLoadState("domcontentloaded"); await googleSignIn(popup); }
      await delay(2000, 3000);
    }

    // Glassdoor "Apply" button redirects to company site
    const applyBtn = page.locator([
      'button[data-test="apply-btn"]',
      'a[data-test="apply-link"]',
      'button:has-text("Apply")',
      'a:has-text("Apply now")',
    ].join(", ")).first();

    if (!await applyBtn.isVisible({ timeout: 8000 }).catch(() => false)) {
      return { result: "no-easy-apply", note: "No Glassdoor apply button found" };
    }

    const [newPage] = await Promise.all([
      page.context().waitForEvent("page", { timeout: 10000 }).catch(() => null),
      applyBtn.click(),
    ]);
    const targetPage = newPage ?? page;
    if (newPage) await newPage.waitForLoadState("domcontentloaded").catch(() => {});
    await delay(2500, 4000);
    const extUrl = targetPage.url();
    const res = await applyExternal(targetPage, extUrl, job);
    if (newPage) await newPage.close().catch(() => {});
    return { result: res.result, note: `glassdoor → ${res.note}` };
  } catch (e: any) {
    await snap(page, "gd-error").catch(() => {});
    return { result: "failed", note: `glassdoor error: ${e.message?.split("\n")[0]}` };
  }
}

// ── JobStreet apply handler ───────────────────────────────────────────────────

async function applyJobStreet(
  page: Page,
  job: { title: string; company: string; link: string }
): Promise<{ result: "applied" | "failed" | "no-easy-apply"; note: string }> {
  try {
    await page.goto(job.link, { waitUntil: "domcontentloaded", timeout: 30000 });
    await delay(2500, 4000);
    await snap(page, `js-${job.title.substring(0, 20).replace(/[^a-z0-9]/gi, "-")}`);

    const applyBtn = page.locator([
      'a[data-automation="apply-button"]',
      'button[data-automation="apply-button"]',
      'a:has-text("Apply")',
      'button:has-text("Apply")',
    ].join(", ")).first();

    if (!await applyBtn.isVisible({ timeout: 8000 }).catch(() => false)) {
      return { result: "no-easy-apply", note: "No JobStreet apply button" };
    }

    const [newPage] = await Promise.all([
      page.context().waitForEvent("page", { timeout: 10000 }).catch(() => null),
      applyBtn.click(),
    ]);
    const targetPage = newPage ?? page;
    if (newPage) await newPage.waitForLoadState("domcontentloaded").catch(() => {});
    await delay(2500, 4000);

    // JobStreet native application or redirect to ATS
    const extUrl = targetPage.url();
    if (extUrl.includes("jobstreet.com") && extUrl.includes("/apply")) {
      // JobStreet native form
      await fillFormFields(targetPage);
      await delay(800, 1500);
      const submitBtn = targetPage.locator('button[type="submit"], button:has-text("Submit")').first();
      if (await submitBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
        await submitBtn.click();
        await delay(2500, 4000);
        if (newPage) await newPage.close().catch(() => {});
        return { result: "applied", note: "jobstreet native form" };
      }
    }
    const res = await applyExternal(targetPage, extUrl, job);
    if (newPage) await newPage.close().catch(() => {});
    return { result: res.result, note: `jobstreet → ${res.note}` };
  } catch (e: any) {
    await snap(page, "js-error").catch(() => {});
    return { result: "failed", note: `jobstreet error: ${e.message?.split("\n")[0]}` };
  }
}

// ── Kalibrr apply handler ─────────────────────────────────────────────────────

async function applyKalibrr(
  page: Page,
  job: { title: string; company: string; link: string }
): Promise<{ result: "applied" | "failed" | "no-easy-apply"; note: string }> {
  try {
    await page.goto(job.link, { waitUntil: "domcontentloaded", timeout: 30000 });
    await delay(2500, 4000);
    await snap(page, `kal-${job.title.substring(0, 20).replace(/[^a-z0-9]/gi, "-")}`);

    // Login check
    if (page.url().includes("/login") || page.url().includes("sign-in")) {
      const googleBtn = page.locator('button:has-text("Google"), a:has-text("Sign in with Google")').first();
      if (await googleBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
        const [popup] = await Promise.all([
          page.context().waitForEvent("page", { timeout: 8000 }).catch(() => null),
          googleBtn.click(),
        ]);
        if (popup) { await popup.waitForLoadState("domcontentloaded"); await googleSignIn(popup); }
        await delay(2000, 3000);
        await page.goto(job.link, { waitUntil: "domcontentloaded", timeout: 30000 });
        await delay(2000, 3000);
      }
    }

    const applyBtn = page.locator([
      'button:has-text("Apply")',
      'a:has-text("Apply")',
      '.k-apply-btn',
    ].join(", ")).first();

    if (!await applyBtn.isVisible({ timeout: 8000 }).catch(() => false)) {
      return { result: "no-easy-apply", note: "No Kalibrr apply button" };
    }
    await applyBtn.click();
    await delay(2000, 3500);
    await fillFormFields(page);
    await delay(600, 1200);

    const submitBtn = page.locator('button[type="submit"], button:has-text("Submit"), button:has-text("Apply")').first();
    if (await submitBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
      await submitBtn.click();
      await delay(2500, 4000);
      await snap(page, "kalibrr-submitted");
      return { result: "applied", note: "kalibrr form submitted" };
    }
    return { result: "failed", note: "kalibrr — no submit button" };
  } catch (e: any) {
    await snap(page, "kal-error").catch(() => {});
    return { result: "failed", note: `kalibrr error: ${e.message?.split("\n")[0]}` };
  }
}

// ── Main per-job router ───────────────────────────────────────────────────────

async function applyToJob(
  page: Page,
  job: { title: string; company: string; link: string; platform?: string }
): Promise<{ result: "applied" | "no-easy-apply" | "already-applied" | "failed"; note: string }> {
  const platform = job.platform ?? detectPlatform(job.link);
  console.log(`  🏢 Platform: ${platform.toUpperCase()}`);

  switch (platform) {
    case "linkedin":
      return linkedinEasyApply(page, job);
    case "indeed": {
      const r = await applyIndeed(page, job);
      return { result: r.result === "no-easy-apply" ? "no-easy-apply" : r.result, note: r.note };
    }
    case "microsoft": {
      const r = await applyMicrosoft(page, job);
      return { result: r.result === "no-easy-apply" ? "no-easy-apply" : r.result, note: r.note };
    }
    case "glassdoor": {
      const r = await applyGlassdoor(page, job);
      return { result: r.result === "no-easy-apply" ? "no-easy-apply" : r.result, note: r.note };
    }
    case "jobstreet": {
      const r = await applyJobStreet(page, job);
      return { result: r.result === "no-easy-apply" ? "no-easy-apply" : r.result, note: r.note };
    }
    case "kalibrr": {
      const r = await applyKalibrr(page, job);
      return { result: r.result === "no-easy-apply" ? "no-easy-apply" : r.result, note: r.note };
    }
    default:
      // Direct URL to a company career page — use ATS detection
      return applyExternal(page, job.link, job).then(r => ({
        result: r.result === "applied" ? "applied" : "failed",
        note: r.note,
      }));
  }
}

// ── Profile answers — smart label-to-value mapping ───────────────────────────

function answerForLabel(label: string): string {
  const l = label.toLowerCase();
  if (l.includes("first name") || l.includes("firstname"))          return PROFILE.firstName;
  if (l.includes("last name")  || l.includes("lastname"))           return PROFILE.lastName;
  if (l.includes("full name")  || l.includes("your name") || l === "name") return PROFILE.fullName;
  if (l.includes("email"))                                           return PROFILE.email;
  if (l.includes("phone") || l.includes("mobile") || l.includes("contact number")) return PROFILE.phone;
  if (l.includes("linkedin"))                                        return PROFILE.linkedin;
  if (l.includes("github"))                                          return PROFILE.github;
  if (l.includes("portfolio") || l.includes("website") || l.includes("personal site")) return PROFILE.portfolio;
  if (l.includes("school") || l.includes("university") || l.includes("institution")) return PROFILE.school;
  if (l.includes("degree") || l.includes("program") || l.includes("course"))        return PROFILE.degree;
  if (l.includes("major") || l.includes("field of study"))          return "Computer Science";
  if (l.includes("gpa") || l.includes("grade point"))               return "3.8";
  if (l.includes("graduation") || l.includes("grad year") || l.includes("expected year")) return "2027";
  if (l.includes("city") || l.includes("location") || l.includes("current city"))   return "Quezon City";
  if (l.includes("country"))                                         return "Philippines";
  if (l.includes("nationality"))                                     return "Filipino";
  if (l.includes("start date") || l.includes("available") || l.includes("earliest start")) return "June 2026";
  if (l.includes("notice period") || l.includes("notice"))          return "Immediately";
  if (l.includes("duration") || l.includes("internship length"))    return "6 months";
  if (l.includes("hours per week") || l.includes("weekly hours"))   return "40";
  if (l.includes("salary") || l.includes("expected compensation") || l.includes("desired pay")) return "Negotiable";
  if (l.includes("gender"))                                          return "Male";
  if (l.includes("citizen") || l.includes("visa") || l.includes("work authorization")) return "Yes";
  if (l.includes("sponsor"))                                         return "No";
  if (l.includes("years of experience") || l.includes("experience (years)"))         return "1";
  if (l.includes("referral") || l.includes("heard about") || l.includes("how did")) return "LinkedIn";
  if (l.includes("cover letter") || l.includes("message") || l.includes("about yourself") ||
      l.includes("tell us") || l.includes("why") || l.includes("motivation"))
    return (
      "I am a 3rd-year BS Computer Science student at the Polytechnic University of the Philippines (PUP Manila) " +
      "with hands-on experience in Python automation, TypeScript, Azure AI, and Docker. " +
      "As a Gold Microsoft Learn Student Ambassador and President of PUP Microsoft Student Community, " +
      "I have led hackathons, built AI automation pipelines, and shipped production blockchain systems. " +
      "I won Hackbayanihan 2025 (Microsoft/Techbayanihan NGO) and GDG Sparkfest 2025. " +
      "I am seeking a paid internship starting June 2026 for my required 200-hour OJT. " +
      "I am a fast learner, highly motivated, and excited to contribute to your team."
    );
  return "";
}

// ── Generic form filler — works across all ATS systems ───────────────────────

async function fillFormFields(page: Page) {
  try {
  // Upload resume to any visible file input
  const fileInputs = await page.$$('input[type="file"]').catch(() => []);
  for (const fi of fileInputs) {
    const accept  = (await fi.getAttribute("accept") ?? "").toLowerCase();
    const isPdfOk = accept.includes("pdf") || accept === "" || accept.includes("*");
    if (isPdfOk || accept.includes("doc")) {
      if (fs.existsSync(PROFILE.resumePath)) {
        console.log("    📎 Uploading resume...");
        await fi.setInputFiles(PROFILE.resumePath).catch(() => {});
        await delay(1500, 2500);
        break;
      }
    }
  }

  // Fill all text inputs by matching their label text
  const inputs = await page.$$('input:not([type="file"]):not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"])');
  for (const input of inputs) {
    try {
      const visible = await input.isVisible().catch(() => false);
      if (!visible) continue;
      const current = await input.inputValue().catch(() => "");
      if (current) continue; // already filled

      // Get label: via for/id, aria-label, placeholder, closest <label>, data-label
      const labelText = await input.evaluate((el: any) => {
        const ariaLabel = el.getAttribute("aria-label") ?? "";
        if (ariaLabel) return ariaLabel;
        const placeholder = el.getAttribute("placeholder") ?? "";
        if (placeholder) return placeholder;
        const id = el.getAttribute("id") ?? el.getAttribute("name") ?? "";
        if (id) {
          const forEl = document.querySelector(`label[for="${id}"]`);
          if (forEl) return forEl.textContent ?? "";
        }
        const closest = el.closest("label, [class*='field'], [class*='form-group'], [class*='input-wrapper']");
        if (closest) {
          const labelEl = closest.querySelector("label, [class*='label'], span[class*='title']");
          if (labelEl) return labelEl.textContent ?? "";
        }
        return el.getAttribute("name") ?? "";
      }).catch(() => "");

      const answer = answerForLabel(labelText.trim());
      if (answer) {
        await input.click({ timeout: 3000 }).catch(() => {});
        await delay(80, 180);
        await input.fill(answer, { timeout: 5000 }).catch(() => {});
        await delay(150, 350);
      }
    } catch { /* skip non-interactable fields */ }
  }

  // Fill textareas
  const textareas = await page.$$("textarea");
  for (const ta of textareas) {
    try {
      const visible = await ta.isVisible().catch(() => false);
      if (!visible) continue;
      const current = await ta.inputValue().catch(() => "");
      if (current) continue;
      const labelText = await ta.evaluate((el: any) => {
        const aria = el.getAttribute("aria-label") ?? "";
        if (aria) return aria;
        const ph = el.getAttribute("placeholder") ?? "";
        if (ph) return ph;
        const id = el.getAttribute("id") ?? "";
        if (id) { const f = document.querySelector(`label[for="${id}"]`); if (f) return f.textContent ?? ""; }
        return "cover letter";
      }).catch(() => "cover letter");
      const answer = answerForLabel(labelText.trim());
      if (answer) {
        await ta.click({ timeout: 3000 }).catch(() => {});
        await delay(100, 200);
        await ta.fill(answer, { timeout: 5000 }).catch(() => {});
        await delay(200, 400);
      }
    } catch { /* skip */ }
  }

  // Handle <select> dropdowns
  const selects = await page.$$("select");
  for (const sel of selects) {
    try {
      const visible = await sel.isVisible().catch(() => false);
      if (!visible) continue;
      const labelText = await sel.evaluate((el: any) => {
        const aria = el.getAttribute("aria-label") ?? "";
        if (aria) return aria;
        const id = el.getAttribute("id") ?? "";
        if (id) { const f = document.querySelector(`label[for="${id}"]`); if (f) return f.textContent ?? ""; }
        return el.getAttribute("name") ?? "";
      }).catch(() => "");
      const opts = await sel.$$("option");
      const optValues = await Promise.all(opts.map(o => o.getAttribute("value").catch(() => "")));
      const optTexts  = await Promise.all(opts.map(o => o.evaluate((e: any) => e.textContent ?? "").catch(() => "")));

      const expectedAnswer = answerForLabel(labelText).toLowerCase();
      let chosen = -1;
      if (expectedAnswer) {
        chosen = optTexts.findIndex(t => t.toLowerCase().includes(expectedAnswer));
        if (chosen < 0) chosen = optValues.findIndex(v => v.toLowerCase().includes(expectedAnswer));
      }
      if (chosen < 0) chosen = optTexts.findIndex(t => /^yes$/i.test(t.trim()));
      if (chosen > 0) {
        await sel.selectOption({ index: chosen }).catch(() => {});
        await delay(200, 400);
      } else if (optValues.length > 1) {
        await sel.selectOption({ index: 1 }).catch(() => {});
        await delay(200, 400);
      }
    } catch { /* skip */ }
  }

  // Handle radio buttons — prefer "Yes" answers
  const radioGroups = await page.$$('fieldset, [role="radiogroup"], [class*="radio-group"]');
  for (const group of radioGroups) {
    try {
      const groupLabel = await group.evaluate((el: any) => {
        const legend = el.querySelector("legend, [class*='label'], [class*='title']");
        return legend?.textContent?.toLowerCase() ?? "";
      }).catch(() => "");
      const radios = await group.$$('input[type="radio"], [role="radio"]');
      if (radios.length === 0) continue;

      const anyChecked = await group.$('input[type="radio"]:checked, [role="radio"][aria-checked="true"]');
      if (anyChecked) continue;

      const radioLabels = await Promise.all(radios.map(r => r.evaluate((el: any) => {
        const id = el.getAttribute("id") ?? el.getAttribute("value") ?? "";
        const forEl = id ? document.querySelector(`label[for="${id}"]`) : null;
        const sibling = el.nextElementSibling;
        const parent = el.closest("label");
        return (forEl?.textContent ?? sibling?.textContent ?? parent?.textContent ?? el.getAttribute("value") ?? "").toLowerCase().trim();
      }).catch(() => "")));

      const preferred = answerForLabel(groupLabel).toLowerCase();
      let pickIdx = radioLabels.findIndex(l => l === "yes" || l.startsWith("yes"));
      if (preferred && pickIdx < 0) pickIdx = radioLabels.findIndex(l => l.includes(preferred));
      if (pickIdx >= 0) {
        await radios[pickIdx].click({ timeout: 3000 }).catch(() => {});
        await delay(150, 300);
      }
    } catch { /* skip */ }
  }

  // Handle checkboxes — check "I agree", "terms", "consent"
  const checkboxes = await page.$$('input[type="checkbox"]');
  for (const cb of checkboxes) {
    const checked = await cb.isChecked().catch(() => true);
    if (checked) continue;
    const labelText = await cb.evaluate((el: any) => {
      const id = el.getAttribute("id") ?? "";
      const f = id ? document.querySelector(`label[for="${id}"]`) : null;
      const parent = el.closest("label");
      return (f?.textContent ?? parent?.textContent ?? "").toLowerCase();
    }).catch(() => "");
    if (labelText.includes("agree") || labelText.includes("terms") || labelText.includes("consent") ||
        labelText.includes("privacy") || labelText.includes("confirm")) {
      await cb.click({ timeout: 3000 }).catch(() => {});
      await delay(150, 300);
    }
  }
  } catch { /* ignore context-destroyed errors during form fill */ }
}

// ── ATS detection ─────────────────────────────────────────────────────────────

function detectATS(url: string): string {
  if (url.includes("greenhouse.io") || url.includes("boards.greenhouse.io") || url.includes("grnh.se")) return "greenhouse";
  if (url.includes("lever.co") || url.includes("jobs.lever.co"))  return "lever";
  if (url.includes("myworkdayjobs.com") || url.includes("workday.com")) return "workday";
  if (url.includes("ashbyhq.com") || url.includes("jobs.ashbyhq.com"))  return "ashby";
  if (url.includes("icims.com"))        return "icims";
  if (url.includes("bamboohr.com"))     return "bamboohr";
  if (url.includes("smartrecruiters.com")) return "smartrecruiters";
  if (url.includes("jobvite.com"))      return "jobvite";
  if (url.includes("taleo.net"))        return "taleo";
  if (url.includes("successfactors.com") || url.includes("sap.com/careers")) return "successfactors";
  if (url.includes("careers.google.com") || url.includes("careers.microsoft.com")) return "big-tech";
  return "generic";
}

// ── ATS-specific submit finders ───────────────────────────────────────────────

async function submitApplication(page: Page, ats: string): Promise<boolean> {
  const submitSelectors: Record<string, string[]> = {
    greenhouse:      ['#submit_app', 'input[type="submit"]', 'button[type="submit"]'],
    lever:           ['button[type="submit"].template-btn-submit', 'button[type="submit"]'],
    workday:         ['button[data-automation-id="bottom-navigation-next-button"]',
                      'button[data-automation-id="bottom-navigation-done-button"]',
                      'button[aria-label*="Submit"]'],
    ashby:           ['button[type="submit"]', 'button[data-testid*="submit"]'],
    icims:           ['input[type="submit"][value*="Submit"]', 'button[type="submit"]'],
    bamboohr:        ['button#submit-btn', 'button[type="submit"]'],
    smartrecruiters: ['button[data-ui="submit-btn"]', 'button[type="submit"]'],
    jobvite:         ['input[type="submit"]', 'button[type="submit"]'],
    taleo:           ['a[id*="applyButton"]', 'button[type="submit"]'],
    generic:         ['button[type="submit"]', 'input[type="submit"]',
                      'button:text-matches("Submit|Apply Now|Send Application|Complete Application", "i")'],
  };
  const candidates = submitSelectors[ats] ?? submitSelectors.generic;
  for (const sel of candidates) {
    try {
      const btn = page.locator(sel).first();
      if (await btn.isVisible({ timeout: 3000 }).catch(() => false)) {
        console.log(`    🚀 Submitting via [${sel}]...`);
        await btn.click();
        await delay(2500, 4000);
        await snap(page, "submitted");
        return true;
      }
    } catch {}
  }
  return false;
}

// ── Multi-step navigation (Workday, iCIMS, generic wizard forms) ──────────────

async function navigateMultiStep(page: Page, ats: string): Promise<"next" | "submit" | "none"> {
  // Submit button check first
  const submitPatterns = [
    'button[aria-label*="Submit"]',
    'button[type="submit"]',
    'input[type="submit"]',
    'button:has-text("Submit")',
    'button:has-text("Apply Now")',
    'button:has-text("Send Application")',
    'button:has-text("Complete Application")',
    'button:has-text("Submit Application")',
    'button[data-automation-id*="done"]',
    'button[data-qa="btn-submit-app"]',
    'button.btn-submit',
  ];
  for (const sel of submitPatterns) {
    try {
      const btn = page.locator(sel).first();
      if (await btn.isVisible({ timeout: 1500 }).catch(() => false)) return "submit";
    } catch {}
  }

  // Next button
  const nextPatterns = [
    'button[aria-label*="Next"]',
    'button[aria-label*="Continue"]',
    'button:has-text("Next")',
    'button:has-text("Continue")',
    'button[data-automation-id*="next"]',
    'button[data-automation-id*="continue"]',
    '.artdeco-button--primary',
  ];
  for (const sel of nextPatterns) {
    try {
      const btn = page.locator(sel).first();
      if (await btn.isVisible({ timeout: 1500 }).catch(() => false)) return "next";
    } catch {}
  }
  return "none";
}

// ── Apply to external company career page ─────────────────────────────────────

async function applyExternal(
  page: Page,
  url: string,
  job: { title: string; company: string }
): Promise<{ result: "applied" | "failed"; note: string }> {
  try {
    console.log(`  🌐 Navigating to company application page...`);
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
    await delay(2500, 4000);
    await snap(page, `ext-${job.company.substring(0, 15).replace(/[^a-z0-9]/gi, "-")}`);

    const ats = detectATS(page.url());
    console.log(`  🏢 ATS detected: ${ats} | URL: ${page.url().substring(0, 70)}`);

    // ── Step 0: If we landed on a job listing/careers page, find the specific job ──
    const hasForm = await page.locator('input[type="text"], input[type="email"], textarea, input[type="file"]').first().isVisible({ timeout: 3000 }).catch(() => false);
    const hasApplyBtn = await page.locator('button:has-text("Apply"), a:has-text("Apply"), [class*="apply"]').first().isVisible({ timeout: 2000 }).catch(() => false);
    if (!hasForm) {
      console.log(`    🔍 On listing page — searching for job: "${job.title}"...`);
      // Try search box
      const searchInputSels = ['input[placeholder*="Search"], input[placeholder*="search"], input[name*="search"], input[name*="query"], input[aria-label*="Search"], input[aria-label*="search"], input[id*="search"]'];
      let searched = false;
      for (const sel of searchInputSels) {
        const inp = page.locator(sel).first();
        if (await inp.isVisible({ timeout: 2000 }).catch(() => false)) {
          const keywords = job.title.replace(/intern(ship)?/gi, "").trim().split(/\s+/).slice(0, 3).join(" ");
          await inp.click();
          await inp.fill(keywords);
          await page.keyboard.press("Enter");
          await delay(2000, 3000);
          searched = true;
          console.log(`    🔎 Searched for: "${keywords}"`);
          break;
        }
      }

      // Find the best matching job link
      const titleWords = job.title.toLowerCase().replace(/intern(ship)?/gi, "").trim().split(/\s+/).filter(w => w.length > 2);
      const jobLinks = await page.evaluate((words: string[]) => {
        const careerHrefKeywords = ["job", "career", "position", "opening", "role", "intern", "vacancy", "recruit", "apply", "greenhouse", "lever", "workday", "ashby", "smartrecruiters", "bamboohr"];
        const anchors = Array.from(document.querySelectorAll("a[href]")) as HTMLAnchorElement[];
        const candidates: { href: string; text: string; score: number }[] = [];
        for (const a of anchors) {
          const text = (a.textContent ?? "").trim().toLowerCase();
          if (!text || text.length > 200 || text.length < 3) continue;
          const textScore = words.filter(w => text.includes(w)).length;
          if (textScore < 2) continue; // require at least 2 keyword matches
          const hrefLower = (a.href ?? "").toLowerCase();
          const hrefBonus = careerHrefKeywords.some(k => hrefLower.includes(k)) ? 2 : 0;
          candidates.push({ href: a.href, text: a.textContent?.trim() ?? "", score: textScore + hrefBonus });
        }
        return candidates.sort((a, b) => b.score - a.score).slice(0, 3);
      }, titleWords);

      if (jobLinks.length > 0) {
        console.log(`    🎯 Found job link: "${jobLinks[0].text.substring(0, 60)}" (score ${jobLinks[0].score})`);
        await page.goto(jobLinks[0].href, { waitUntil: "domcontentloaded", timeout: 20000 });
        await delay(2000, 3000);
        console.log(`    📄 Job page: ${page.url().substring(0, 70)}`);
      } else if (!searched) {
        // No matching link — try clicking any visible "Apply" on listing
        const anyApply = page.locator('a:has-text("Apply"), button:has-text("Apply")').first();
        if (await anyApply.isVisible({ timeout: 2000 }).catch(() => false)) {
          await anyApply.click();
          await delay(2000, 3000);
        }
      }
    }

    // Some ATS pages require clicking an "Apply" button to load the actual form
    const applyPageBtns = [
      'a:has-text("Apply for this job")', 'a:has-text("Apply for this position")',
      'a:has-text("Apply Now")', 'a:has-text("Apply")',
      'button:has-text("Apply for this job")', 'button:has-text("Apply for this position")',
      'button:has-text("Apply Now")',
      'button:has-text("Apply")', 'a[class*="apply"]', '.apply-btn', '#applyButton',
      'a.btn-apply', '[data-button-type="apply"]', '[data-action="apply"]',
      '[data-ui="apply-btn"]', 'a[href*="/apply"]',
    ];
    const preApplyUrl = page.url();
    let applyClicked = false;
    for (const sel of applyPageBtns) {
      try {
        const btn = page.locator(sel).first();
        if (await btn.isVisible({ timeout: 2000 }).catch(() => false)) {
          console.log(`    🖱️  Clicking apply button [${sel}]...`);
          await btn.click({ timeout: 5000 }).catch(() => {});
          await delay(2500, 4000);
          applyClicked = true;

          // If click opened a new tab, close it and navigate main page there
          const allPages = page.context().pages();
          if (allPages.length > 1) {
            const newTab = allPages.find(p => p !== page);
            if (newTab) {
              await newTab.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => {});
              const newTabUrl = newTab.url();
              console.log(`    🪟 New tab: ${newTabUrl.substring(0, 70)}`);
              await newTab.close().catch(() => {});
              // Only follow the new tab if it's a real ATS/application page (not LinkedIn or social)
              const skipDomains = ["linkedin.com", "twitter.com", "facebook.com", "instagram.com", "about:blank"];
              if (newTabUrl && !skipDomains.some(d => newTabUrl.includes(d))) {
                await page.goto(newTabUrl, { waitUntil: "domcontentloaded", timeout: 25000 }).catch(() => {});
                await delay(1500, 2500);
              } else {
                console.log(`    ⚠️  New tab was ${newTabUrl.includes("linkedin.com") ? "LinkedIn" : "a social link"} — ignoring`);
              }
            }
          }
          break;
        }
      } catch {}
    }

    // Fallback: try /apply suffix if on a job detail page and no button was clicked
    if (!applyClicked) {
      const curUrl = page.url();
      const isJobDetailPage = /\/job\/|\/jobs\/\d+|\/position\//i.test(curUrl) || curUrl !== preApplyUrl;
      if (isJobDetailPage) {
        const applyUrl = curUrl.replace(/\/$/, "") + "/apply";
        console.log(`    🔗 Trying direct /apply URL: ${applyUrl.substring(0, 70)}`);
        try {
          const resp = await page.goto(applyUrl, { waitUntil: "domcontentloaded", timeout: 15000 });
          if (resp && resp.status() < 400) {
            await delay(2000, 3000);
            applyClicked = true;
          } else {
            await page.goto(curUrl, { waitUntil: "domcontentloaded", timeout: 15000 }).catch(() => {});
          }
        } catch {
          await page.goto(curUrl, { waitUntil: "domcontentloaded", timeout: 15000 }).catch(() => {});
        }
      }
    }

    // After clicking the apply button, the page may have redirected to a real ATS URL
    // Re-detect and handle specialized ATS flows
    const postClickUrl = page.url();
    const postClickAts = detectATS(postClickUrl);
    if (postClickAts !== ats) {
      console.log(`  🔀 Redirected → new ATS: ${postClickAts} | ${postClickUrl.substring(0, 70)}`);
    }

    // Wait for the form to appear
    await page.waitForSelector('form, input[type="text"], input[type="email"], textarea', {
      timeout: 10000, state: "attached",
    }).catch(() => {});
    await delay(1000, 1500);

    // Re-detect ATS after possible redirect
    const finalAts = detectATS(page.url());

    // Workday has a very specific multi-step flow
    if (finalAts === "workday") {
      return await applyWorkday(page, job);
    }

    // SmartRecruiters: dedicated handler for both oneclick-ui and regular forms
    if (finalAts === "smartrecruiters") {
      return await applySmartRecruiters(page, job);
    }

    // Greenhouse: dedicated handler
    if (finalAts === "greenhouse") {
      return await applyGreenhouse(page, job);
    }

    // Lever: dedicated handler
    if (finalAts === "lever") {
      return await applyLever(page, job);
    }

    // For all other ATS: fill fields, then multi-step navigate to submit
    const MAX_STEPS = 10;
    for (let step = 1; step <= MAX_STEPS; step++) {
      await fillFormFields(page);
      await delay(600, 1200);
      await snap(page, `ext-step-${step}`);

      const action = await navigateMultiStep(page, finalAts);

      if (action === "submit") {
        const submitted = await submitApplication(page, finalAts);
        if (submitted) {
          // Check for success indicators
          await delay(2000, 3000);
          const bodyText = await page.evaluate(() => document.body?.innerText ?? "").catch(() => "");
          const successWords = ["thank you", "application received", "successfully submitted", "we'll be in touch", "submitted"];
          const isSuccess = successWords.some(w => bodyText.toLowerCase().includes(w));
          console.log(`    ${isSuccess ? "✅" : "⚠️ "} Form submitted (${isSuccess ? "confirmed" : "unconfirmed"}) via ${finalAts}`);
          await snap(page, "ext-submitted");
          return { result: "applied", note: `${finalAts} — submitted${isSuccess ? " (confirmed)" : ""}` };
        }
        return { result: "failed", note: `${finalAts} — submit button click failed` };
      } else if (action === "next") {
        console.log(`    ➡️  Step ${step} — next...`);
        const nextBtn = page.locator([
          'button[aria-label*="Next"]', 'button[aria-label*="Continue"]',
          'button:has-text("Next")', 'button:has-text("Continue")',
          'button[data-automation-id*="next"]',
        ].join(", ")).first();
        await nextBtn.click().catch(() => {});
        await delay(1500, 2500);
      } else {
        // No submit/next — might be a single-page form or we're done
        // Try a final submit attempt
        const submitted = await submitApplication(page, finalAts);
        if (submitted) {
          return { result: "applied", note: `${finalAts} — single-page submit` };
        }
        await snap(page, "ext-no-button");
        return { result: "failed", note: `${ats} — no next/submit button at step ${step}` };
      }
    }
    return { result: "failed", note: `${ats} — exceeded max steps` };

  } catch (e: any) {
    await snap(page, "ext-error").catch(() => {});
    return { result: "failed", note: `external apply error: ${e.message?.split("\n")[0] ?? "unknown"}` };
  }
}

// ── SmartRecruiters handler ───────────────────────────────────────────────────

async function applySmartRecruiters(
  page: Page,
  job: { title: string; company: string }
): Promise<{ result: "applied" | "failed"; note: string }> {
  // Wait for SR form to fully render
  await page.waitForSelector(
    '#srm-firstName, input[name="firstName"], input[placeholder*="First"], form',
    { timeout: 10000, state: "attached" }
  ).catch(() => {});
  await delay(1500, 2500);

  // Fill SR-specific fields by ID first, then fall back to generic fill
  const srFields: [string, string][] = [
    ['#srm-firstName, input[name="firstName"], input[id*="firstName"], input[placeholder*="First name"]', PROFILE.firstName],
    ['#srm-lastName,  input[name="lastName"],  input[id*="lastName"],  input[placeholder*="Last name"]',  PROFILE.lastName],
    ['#srm-email,     input[name="email"],      input[type="email"]',                                     PROFILE.email],
    ['#srm-phone,     input[name="phone"],      input[type="tel"]',                                       "09173000000"],
  ];
  for (const [sels, val] of srFields) {
    if (!val) continue;
    for (const sel of sels.split(",").map(s => s.trim())) {
      try {
        const el = page.locator(sel).first();
        if (await el.isVisible({ timeout: 2000 }).catch(() => false)) {
          const cur = await el.inputValue().catch(() => "");
          if (!cur.trim()) await el.fill(val, { timeout: 3000 });
          break;
        }
      } catch {}
    }
  }

  // Resume upload
  const resumeInput = page.locator('input[type="file"]').first();
  if (await resumeInput.isVisible({ timeout: 3000 }).catch(() => false) && fs.existsSync(PROFILE.resumePath)) {
    console.log("    📎 Uploading resume to SmartRecruiters...");
    await resumeInput.setInputFiles(PROFILE.resumePath);
    await delay(2500, 4000);
  }

  // Run generic form fill for any remaining fields
  await fillFormFields(page);
  await delay(1000, 1500);
  await snap(page, "sr-before-submit");

  // Try every possible SR submit button selector
  const submitSels = [
    'button[data-qa="btn-submit-app"]',
    'button[data-qa="submit-application"]',
    'button[data-ui="submit-btn"]',
    'button.btn-submit',
    'button.apply-button',
    '#srm-apply-btn',
    'button[type="submit"]',
    'button:has-text("Apply")',
    'button:has-text("Submit")',
    'button:has-text("Send Application")',
    'input[type="submit"]',
  ];

  for (const sel of submitSels) {
    try {
      const btn = page.locator(sel).first();
      if (await btn.isVisible({ timeout: 2000 }).catch(() => false)) {
        // Check it's not disabled
        const disabled = await btn.isDisabled().catch(() => false);
        if (disabled) {
          console.log(`    ⚠️  Submit btn [${sel}] found but disabled — filling more fields...`);
          await fillFormFields(page);
          await delay(1000, 1500);
        }
        console.log(`    🚀 Submitting via SmartRecruiters [${sel}]...`);
        await btn.click({ timeout: 5000 });
        await delay(3000, 5000);
        await snap(page, "sr-submitted");
        const bodyText = await page.evaluate(() => document.body?.innerText ?? "").catch(() => "");
        const isSuccess = ["thank you", "application received", "successfully", "submitted", "we received"].some(
          w => bodyText.toLowerCase().includes(w)
        );
        console.log(`    ${isSuccess ? "✅" : "⚠️ "} SmartRecruiters submit (${isSuccess ? "confirmed" : "unconfirmed"})`);
        return { result: "applied", note: `smartrecruiters — ${isSuccess ? "confirmed" : "unconfirmed"}` };
      }
    } catch {}
  }
  return { result: "failed", note: "smartrecruiters — no submit button found after exhaustive search" };
}

// ── Greenhouse handler ────────────────────────────────────────────────────────

async function applyGreenhouse(
  page: Page,
  job: { title: string; company: string }
): Promise<{ result: "applied" | "failed"; note: string }> {
  await page.waitForSelector('form#application_form, form, input[name="first_name"]', {
    timeout: 10000, state: "attached"
  }).catch(() => {});
  await delay(1500, 2500);

  // Greenhouse-specific fields
  const ghFields: [string, string][] = [
    ['input#first_name, input[name="first_name"]', PROFILE.firstName],
    ['input#last_name,  input[name="last_name"]',  PROFILE.lastName],
    ['input#email,      input[name="email"]',       PROFILE.email],
    ['input#phone,      input[name="phone"]',       "09173000000"],
  ];
  for (const [sel, val] of ghFields) {
    if (!val) continue;
    for (const s of sel.split(",").map(x => x.trim())) {
      try {
        const el = page.locator(s).first();
        if (await el.isVisible({ timeout: 2000 }).catch(() => false)) {
          const cur = await el.inputValue().catch(() => "");
          if (!cur.trim()) await el.fill(val, { timeout: 3000 });
          break;
        }
      } catch {}
    }
  }

  // Resume upload — Greenhouse uses input#resume
  const resumeInput = page.locator('input#resume, input[name="resume"], .field.resume input[type="file"]').first();
  if (await resumeInput.isVisible({ timeout: 3000 }).catch(() => false) && fs.existsSync(PROFILE.resumePath)) {
    console.log("    📎 Uploading resume to Greenhouse...");
    await resumeInput.setInputFiles(PROFILE.resumePath);
    await delay(2500, 4000);
  }

  await fillFormFields(page);
  await delay(800, 1500);
  await snap(page, "gh-before-submit");

  const submitSels = ['#submit_app', 'input[type="submit"][value*="Submit"]', 'button[type="submit"]', 'button:has-text("Submit Application")'];
  for (const sel of submitSels) {
    try {
      const btn = page.locator(sel).first();
      if (await btn.isVisible({ timeout: 2000 }).catch(() => false)) {
        console.log(`    🚀 Submitting via Greenhouse [${sel}]...`);
        await btn.click({ timeout: 5000 });
        await delay(3000, 5000);
        await snap(page, "gh-submitted");
        const bodyText = await page.evaluate(() => document.body?.innerText ?? "").catch(() => "");
        const isSuccess = ["thank you", "application", "submitted", "received"].some(w => bodyText.toLowerCase().includes(w));
        return { result: "applied", note: `greenhouse — ${isSuccess ? "confirmed" : "unconfirmed"}` };
      }
    } catch {}
  }
  return { result: "failed", note: "greenhouse — no submit button found" };
}

// ── Lever handler ─────────────────────────────────────────────────────────────

async function applyLever(
  page: Page,
  job: { title: string; company: string }
): Promise<{ result: "applied" | "failed"; note: string }> {
  await page.waitForSelector('form, input[name="name"], input[name="email"]', {
    timeout: 10000, state: "attached"
  }).catch(() => {});
  await delay(1500, 2500);

  // Lever fields
  const leverFields: [string, string][] = [
    ['input[name="name"]',  PROFILE.fullName],
    ['input[name="email"]', PROFILE.email],
    ['input[name="phone"]', "09173000000"],
  ];
  for (const [sel, val] of leverFields) {
    if (!val) continue;
    try {
      const el = page.locator(sel).first();
      if (await el.isVisible({ timeout: 2000 }).catch(() => false)) {
        const cur = await el.inputValue().catch(() => "");
        if (!cur.trim()) await el.fill(val, { timeout: 3000 });
      }
    } catch {}
  }

  // Resume upload
  const resumeInput = page.locator('input[type="file"][name="resume"], input[type="file"]').first();
  if (await resumeInput.isVisible({ timeout: 3000 }).catch(() => false) && fs.existsSync(PROFILE.resumePath)) {
    console.log("    📎 Uploading resume to Lever...");
    await resumeInput.setInputFiles(PROFILE.resumePath);
    await delay(2500, 4000);
  }

  await fillFormFields(page);
  await delay(800, 1500);
  await snap(page, "lever-before-submit");

  const submitSels = ['button[type="submit"].template-btn-submit', 'button[type="submit"]', 'input[type="submit"]'];
  for (const sel of submitSels) {
    try {
      const btn = page.locator(sel).first();
      if (await btn.isVisible({ timeout: 2000 }).catch(() => false)) {
        console.log(`    🚀 Submitting via Lever [${sel}]...`);
        await btn.click({ timeout: 5000 });
        await delay(3000, 5000);
        await snap(page, "lever-submitted");
        const bodyText = await page.evaluate(() => document.body?.innerText ?? "").catch(() => "");
        const isSuccess = ["thank you", "application", "submitted", "received"].some(w => bodyText.toLowerCase().includes(w));
        return { result: "applied", note: `lever — ${isSuccess ? "confirmed" : "unconfirmed"}` };
      }
    } catch {}
  }
  return { result: "failed", note: "lever — no submit button found" };
}

// ── Workday-specific handler (most complex ATS) ───────────────────────────────

async function applyWorkday(
  page: Page,
  job: { title: string; company: string }
): Promise<{ result: "applied" | "failed"; note: string }> {
  const MAX_STEPS = 12;
  for (let step = 1; step <= MAX_STEPS; step++) {
    await delay(1500, 2500);
    await fillFormFields(page);
    await snap(page, `workday-step-${step}`);

    // Workday-specific: autofill "My Information" section
    for (const [attr, val] of [
      ['data-automation-id*="legalNameSection_firstName"', PROFILE.firstName],
      ['data-automation-id*="legalNameSection_lastName"',  PROFILE.lastName],
      ['data-automation-id*="email"',                      PROFILE.email],
      ['data-automation-id*="phone"',                      PROFILE.phone],
    ] as [string, string][]) {
      if (!val) continue;
      const el = page.locator(`[${attr}] input`).first();
      if (await el.isVisible({ timeout: 1500 }).catch(() => false)) {
        const cur = await el.inputValue().catch(() => "");
        if (!cur) { await el.fill(val); await delay(150, 300); }
      }
    }

    // Handle "My Experience" — resume upload
    const resumeUpload = page.locator('[data-automation-id*="resume"] input[type="file"]').first();
    if (await resumeUpload.isVisible({ timeout: 1500 }).catch(() => false)) {
      if (fs.existsSync(PROFILE.resumePath)) {
        await resumeUpload.setInputFiles(PROFILE.resumePath);
        await delay(2000, 3000);
      }
    }

    const nextBtn = page.locator('[data-automation-id="bottom-navigation-next-button"]').first();
    const doneBtn = page.locator('[data-automation-id="bottom-navigation-done-button"]').first();
    const submitBtn = page.locator('[data-automation-id*="submit"], button[aria-label*="Submit"]').first();

    if (await submitBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
      await submitBtn.click();
      await delay(3000, 5000);
      await snap(page, "workday-submitted");
      return { result: "applied", note: "workday — submitted" };
    } else if (await doneBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
      await doneBtn.click();
      await delay(2000, 3000);
    } else if (await nextBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
      await nextBtn.click();
      await delay(2000, 3000);
    } else {
      return { result: "failed", note: `workday — no navigation at step ${step}` };
    }
  }
  return { result: "failed", note: "workday — exceeded max steps" };
}

// ── LinkedIn job page handler ─────────────────────────────────────────────────

async function linkedinEasyApply(
  page: Page,
  job: { title: string; company: string; link: string }
): Promise<{ result: "applied" | "no-easy-apply" | "already-applied" | "failed"; note: string }> {
  try {
    const cleanLink = job.link.replace(/\?.*$/, "").replace(/\/$/, "") + "/";
    await page.goto(cleanLink, { waitUntil: "domcontentloaded", timeout: 30000 });
    await delay(3000, 4500);

    // Wait for the apply button to appear (LinkedIn uses #jobs-apply-button-id for both Easy Apply and Apply)
    await page.waitForSelector(
      "#jobs-apply-button-id, .jobs-apply-button, .jobs-unified-top-card__content--two-pane",
      { timeout: 15000, state: "attached" }
    ).catch(() => {});
    await delay(1000, 1500);

    const pageTitle = await page.title();
    console.log(`     📄 ${pageTitle.substring(0, 60)}`);
    console.log(`     🔗 ${page.url().substring(0, 70)}`);
    await snap(page, `job-${job.title.substring(0, 20).replace(/[^a-z0-9]/gi, "-")}`);

    // Already applied?
    const appliedBadge = await page.$(".artdeco-inline-feedback--success, [aria-label*='Applied']");
    if (appliedBadge) return { result: "already-applied", note: "Already applied badge" };

    // ── Resolve the main apply button using the definitive selector ───────────
    // LinkedIn uses id="jobs-apply-button-id" for the primary apply button.
    // If text = "Easy Apply" → modal flow
    // If text = "Apply" + role="link" → opens new tab to company ATS

    // Scroll to top — button lives in the top card
    await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
    await delay(500, 800);

    // Try the definitive ID first, fall back to data-job-id and class-based selectors
    let applyBtn: any = await page.$("#jobs-apply-button-id");
    if (!applyBtn) applyBtn = await page.$("button[data-job-id]");
    if (!applyBtn) applyBtn = await page.$(".jobs-apply-button button, .jobs-s-apply button");
    if (!applyBtn) {
      // One more attempt after a brief extra wait (LinkedIn can be slow)
      await delay(2000, 3000);
      applyBtn = await page.$("#jobs-apply-button-id") ??
                 await page.$("button[data-job-id]") ??
                 await page.$(".jobs-apply-button button");
    }

    if (!applyBtn) {
      // Button not found — fall back to company website
      console.log(`  ⏩ No apply button found — trying company website...`);
      return await linkedinFallbackToCompanySite(page, job);
    }

    const btnText = normalizeQuotes((await applyBtn.textContent() ?? "").trim().toLowerCase());
    const btnRole = (await applyBtn.getAttribute("role") ?? "").toLowerCase();
    console.log(`  🔘 Apply button text="${btnText}" role="${btnRole}"`);

    // ── Easy Apply path ───────────────────────────────────────────────────────
    if (btnText.includes("easy apply")) {
      console.log(`  🖱️  Clicking Easy Apply...`);
      await applyBtn.click();
      await delay(1500, 2500);
      await snap(page, "easy-apply-modal-open");
      return await handleLinkedInEasyApplyModal(page, job);
    }

    // ── External Apply path (role="link", opens new tab) ─────────────────────
    if (btnText === "apply" || btnRole === "link") {
      console.log(`  🖱️  Clicking external Apply button...`);
      await applyBtn.click();
      await delay(2500, 4000);

      // Check for new tab — do NOT use waitForEvent (it destabilizes persistent Edge context)
      const allPages = page.context().pages();
      const newTab = allPages.find(p => p !== page);
      if (newTab) {
        await newTab.waitForLoadState("domcontentloaded", { timeout: 8000 }).catch(() => {});
        const newTabUrl = newTab.url();
        console.log(`    🪟 New tab opened: ${newTabUrl.substring(0, 70)}`);
        const skipDomains = ["linkedin.com", "about:blank", "twitter.com", "facebook.com", "instagram.com"];
        await newTab.close().catch(() => {});
        if (!skipDomains.some(d => newTabUrl.includes(d))) {
          await page.goto(newTabUrl, { waitUntil: "domcontentloaded", timeout: 25000 });
          await delay(1500, 2500);
          return await applyExternal(page, newTabUrl, job);
        }
        console.log(`    ⚠️  New tab was LinkedIn or social — ignoring`);
      }

      // No new tab — check if page itself navigated away from LinkedIn
      const curUrl = page.url();
      if (!curUrl.includes("linkedin.com")) {
        return await applyExternal(page, curUrl, job);
      }

      // Still on LinkedIn — fall back to company site
      return await linkedinFallbackToCompanySite(page, job);
    }

    // Unknown button state — fall back
    return await linkedinFallbackToCompanySite(page, job);

  } catch (e: any) {
    await snap(page, "error").catch(() => {});
    return { result: "failed", note: e.message?.split("\n")[0] ?? "unknown error" };
  }
}

// ── LinkedIn Easy Apply modal handler ────────────────────────────────────────

async function handleLinkedInEasyApplyModal(
  page: Page,
  job: { title: string; company: string }
): Promise<{ result: "applied" | "failed"; note: string }> {
  const MAX_STEPS = 12;
  for (let step = 1; step <= MAX_STEPS; step++) {
    await delay(800, 1500);

    // Check modal is still open
    const modal = page.locator(".jobs-easy-apply-modal, div[role='dialog'].artdeco-modal").first();
    if (!await modal.isVisible().catch(() => false)) {
      console.log(`    ℹ️  Modal closed at step ${step}`);
      break;
    }

    await snap(page, `apply-step-${step}`);

    // Fill LinkedIn-specific modal fields
    await fillLinkedInEasyApplyModal(page);

    // Resume upload inside modal
    const fileInput = page.locator(
      '.jobs-easy-apply-modal input[type="file"], div[role="dialog"] input[type="file"]'
    ).first();
    if (await fileInput.isVisible().catch(() => false) && fs.existsSync(PROFILE.resumePath)) {
      console.log("    📎 Uploading resume...");
      await fileInput.setInputFiles(PROFILE.resumePath);
      await delay(1500, 2000);
    }

    // Check for Review / Submit button
    const submitBtn = page.locator(
      'button[aria-label="Submit application"], button[aria-label="Review your application"]'
    ).first();

    if (await submitBtn.isVisible().catch(() => false)) {
      const submitLabel = (await submitBtn.getAttribute("aria-label") ?? "").toLowerCase();
      if (submitLabel.includes("review")) {
        console.log(`    📋 Reviewing application...`);
        await submitBtn.click();
        await delay(1500, 2500);
        const finalSubmit = page.locator('button[aria-label="Submit application"]').first();
        if (await finalSubmit.isVisible({ timeout: 5000 }).catch(() => false)) {
          console.log("    ✅ Submitting LinkedIn Easy Apply...");
          await finalSubmit.click();
          await delay(2000, 3500);
          await snap(page, "li-submitted");
          await page.locator('button[aria-label="Dismiss"]').first().click().catch(() => {});
          return { result: "applied", note: `easy-apply — ${step} steps` };
        }
      } else {
        console.log("    ✅ Submitting LinkedIn Easy Apply...");
        await submitBtn.click();
        await delay(2000, 3500);
        await snap(page, "li-submitted");
        await page.locator('button[aria-label="Dismiss"]').first().click().catch(() => {});
        return { result: "applied", note: `easy-apply — ${step} steps` };
      }
    }

    // Click Next / Continue button
    // LinkedIn uses data-easy-apply-next-button attribute on the Next button
    const nextBtn = page.locator(
      'button[data-easy-apply-next-button], button[aria-label="Continue to next step"],' +
      ' .jobs-easy-apply-modal button.artdeco-button--primary'
    ).first();

    if (await nextBtn.isVisible().catch(() => false)) {
      console.log(`    ➡️  Step ${step} — next...`);
      await nextBtn.click();
      await delay(1000, 2000);
    } else {
      await snap(page, `stuck-step-${step}`);
      await page.locator('button[aria-label="Dismiss"]').first().click().catch(() => {});
      return { result: "failed", note: `linkedin easy apply — no next/submit at step ${step}` };
    }
  }
  return { result: "failed", note: "linkedin easy apply — exceeded max steps" };
}

// ── Fill LinkedIn Easy Apply modal (artdeco component selectors) ──────────────

async function fillLinkedInEasyApplyModal(page: Page): Promise<void> {
  try {
    // Fill artdeco text inputs by reading their associated labels
    const textInputs = await page.$$(
      '.artdeco-text-input--input, input.fb-single-line-text__input,' +
      ' .jobs-easy-apply-modal input[type="text"], div[role="dialog"] input[type="text"]'
    );
    for (const input of textInputs) {
      if (!await input.isVisible().catch(() => false)) continue;
      const curVal = await input.inputValue().catch(() => "");
      if (curVal.trim()) continue; // already filled

      const labelText = await page.evaluate((el: Element) => {
        const id = el.id;
        if (id) {
          const lbl = document.querySelector(`label[for="${id}"]`);
          if (lbl) return lbl.textContent?.trim().toLowerCase() ?? "";
        }
        const parent = el.closest(".artdeco-text-input, [class*='form-element'], [class*='form-item']");
        if (parent) {
          const lbl = parent.querySelector("label.artdeco-text-input--label, label");
          if (lbl) return lbl.textContent?.trim().toLowerCase() ?? "";
        }
        return "";
      }, input as any).catch(() => "");

      const val = answerForLabel(labelText);
      if (val) {
        await (input as any).fill(val, { timeout: 3000 }).catch(() => {});
        await delay(100, 250);
      }
    }

    // LinkedIn selects: phone country code, email address, experience selects
    const selects = await page.$$(
      "select.fb-dash-form-element__select-dropdown," +
      " .jobs-easy-apply-modal select, div[role='dialog'] select"
    );
    for (const sel of selects) {
      if (!await sel.isVisible().catch(() => false)) continue;

      const labelText = await page.evaluate((el: Element) => {
        const id = el.id;
        if (id) {
          const lbl = document.querySelector(`label[for="${id}"]`);
          if (lbl) return lbl.textContent?.trim().toLowerCase() ?? "";
        }
        // LinkedIn uses data-test-text-entity-list-form-title on label wrapper
        const parent = el.closest(
          "[data-test-text-entity-list-form-title], [class*='form-element'], .fb-dash-form-element"
        );
        if (parent) {
          const lbl = parent.querySelector(
            '[data-test-text-entity-list-form-title] span[aria-hidden="true"], label span[aria-hidden="true"], label'
          );
          if (lbl) return lbl.textContent?.trim().toLowerCase() ?? "";
        }
        return "";
      }, sel as any).catch(() => "");

      if (labelText.includes("phone country") || labelText.includes("country code")) {
        await (sel as any).selectOption({ label: "Philippines (+63)" }).catch(async () => {
          await (sel as any).selectOption({ value: "PH" }).catch(() => {});
        });
      } else if (labelText.includes("email")) {
        // Prefer Gmail address
        const opts = await page.evaluate((selectEl: Element) =>
          Array.from(selectEl.querySelectorAll("option")).map(o => ({
            value: (o as HTMLOptionElement).value,
            text: o.textContent ?? "",
          })), sel as any).catch(() => [] as { value: string; text: string }[]);
        const gmailOpt = opts.find((o: any) =>
          o.value.includes("gmail") || o.text.toLowerCase().includes("gmail")
        );
        if (gmailOpt) await (sel as any).selectOption({ value: gmailOpt.value }).catch(() => {});
      } else if (labelText.includes("years of experience") || labelText.includes("experience")) {
        await (sel as any).selectOption({ index: 1 }).catch(() => {});
      } else {
        // Generic: prefer "Yes" option or first non-empty
        const opts = await page.evaluate((selectEl: Element) =>
          Array.from(selectEl.querySelectorAll("option")).map(o => ({
            value: (o as HTMLOptionElement).value,
            text: o.textContent?.trim().toLowerCase() ?? "",
          })), sel as any).catch(() => [] as { value: string; text: string }[]);
        const yesOpt = opts.find((o: any) => /^(yes|true|1)$/i.test(o.value) || o.text === "yes");
        if (yesOpt) await (sel as any).selectOption({ value: yesOpt.value }).catch(() => {});
        else if (opts.length > 1) await (sel as any).selectOption({ index: 1 }).catch(() => {});
      }
      await delay(100, 200);
    }

    // Textareas: cover letter / additional info
    const textareas = await page.$$(
      '.jobs-easy-apply-modal textarea, div[role="dialog"] textarea'
    );
    for (const ta of textareas) {
      if (!await ta.isVisible().catch(() => false)) continue;
      const cur = await ta.inputValue().catch(() => "");
      if (cur.trim()) continue;
      await (ta as any).fill(
        "I am a 3rd-year Computer Science student at Polytechnic University of the Philippines (PUP), " +
        "with hands-on experience in Azure, Docker, TypeScript, and Python. " +
        "I am passionate about software engineering and am seeking an OJT internship (200 hours, June 2026) " +
        "to contribute to impactful projects.",
        { timeout: 3000 }
      ).catch(() => {});
    }

    // Checkboxes — agree to terms/consent
    const checkboxes = await page.$$(
      '.jobs-easy-apply-modal input[type="checkbox"], div[role="dialog"] input[type="checkbox"]'
    );
    for (const cb of checkboxes) {
      const checked = await cb.isChecked().catch(() => true);
      if (checked) continue;
      const lbl = await page.evaluate((el: Element) => {
        const id = el.id;
        const forLbl = id ? document.querySelector(`label[for="${id}"]`) : null;
        return (forLbl?.textContent ?? el.closest("label")?.textContent ?? "").toLowerCase();
      }, cb as any).catch(() => "");
      if (lbl.includes("agree") || lbl.includes("terms") || lbl.includes("consent") || lbl.includes("privacy")) {
        await (cb as any).click({ timeout: 3000 }).catch(() => {});
        await delay(100, 200);
      }
    }
  } catch { /* ignore context-destroyed errors */ }
}

// ── LinkedIn → Company site fallback ─────────────────────────────────────────

async function linkedinFallbackToCompanySite(
  page: Page,
  job: { title: string; company: string; link: string }
): Promise<{ result: "applied" | "no-easy-apply" | "failed"; note: string }> {
  console.log(`  🔎 No direct Apply button — looking for company website...`);

  const companySlug = await page.evaluate((): string | null => {
    const links = Array.from(document.querySelectorAll("a[href*='/company/']")) as HTMLAnchorElement[];
    for (const a of links) {
      const m = a.href.match(/linkedin\.com\/company\/([^/?#]+)/);
      if (m) return m[1];
    }
    return null;
  });

  if (!companySlug) {
    return { result: "no-easy-apply", note: "No Easy Apply, no Apply button, no company slug on page" };
  }

  const aboutUrl = `https://www.linkedin.com/company/${companySlug}/about/`;
  console.log(`  🏢 Company About: ${aboutUrl}`);
  const companyPage = await page.context().newPage();
  let externalApplyUrl: string | null = null;

  try {
    await companyPage.goto(aboutUrl, { waitUntil: "domcontentloaded", timeout: 20000 });
    await companyPage.waitForTimeout(2500);

    const website = await companyPage.evaluate((): string | null => {
      const tracked = document.querySelector<HTMLAnchorElement>(
        'a[data-tracking-control-name*="website"], a[data-tracking-control-name*="visit_website"]'
      );
      if (tracked?.href && !tracked.href.includes("linkedin.com")) return tracked.href.split("?")[0];

      const allText = Array.from(document.querySelectorAll("dt, .org-page-details__definition-term, span"));
      for (const el of allText) {
        if (el.textContent?.trim().toLowerCase() === "website") {
          const next = el.nextElementSibling ?? el.closest("dt")?.nextElementSibling;
          const a = next?.querySelector("a[href]") as HTMLAnchorElement | null;
          if (a?.href && !a.href.includes("linkedin.com")) return a.href.split("?")[0];
        }
      }

      const blocked = ["linkedin.com", "google.com", "facebook.com", "twitter.com", "instagram.com", "youtube.com"];
      const allLinks = Array.from(document.querySelectorAll("a[href]")) as HTMLAnchorElement[];
      for (const a of allLinks) {
        const h = a.href;
        if (!h || blocked.some(b => h.includes(b))) continue;
        if (h.includes("career") || h.includes("job") || h.includes("recruit") ||
            h.includes("lever.co") || h.includes("greenhouse.io") || h.includes("workday") ||
            h.includes("ashbyhq")) return h.split("?")[0];
      }
      for (const a of allLinks) {
        const h = a.href;
        if (h && !blocked.some(b => h.includes(b))) return h.split("?")[0];
      }
      return null;
    });

    if (website) {
      console.log(`  🌐 Company website: ${website}`);
      const base = website.replace(/\/$/, "");
      if (/career|job|recruit|lever\.co|greenhouse\.io|workday|ashbyhq/i.test(base)) {
        externalApplyUrl = base;
      } else {
        const rootDomain = base.replace(/^https?:\/\/(www\.)?/, "").split("/")[0];
        const pathsToTry = [
          "/careers", "/jobs", "/join-us", "/career", "/en/careers", "/work-with-us",
          "/en-sg/careers", "/en-sg/jobs",
        ];
        const subdomainsToTry = [
          `https://careers.${rootDomain}`,
          `https://jobs.${rootDomain}`,
          `https://join.${rootDomain}`,
        ];

        for (const pathSuffix of pathsToTry) {
          try {
            const resp = await companyPage.goto(base + pathSuffix, { waitUntil: "domcontentloaded", timeout: 10000 });
            const status = resp?.status() ?? 0;
            if (status < 400 && companyPage.url() !== base + "/" && !companyPage.url().includes("404")) {
              externalApplyUrl = companyPage.url(); break;
            }
          } catch { continue; }
        }

        if (!externalApplyUrl) {
          for (const subdomain of subdomainsToTry) {
            if (subdomain === base) continue;
            try {
              const resp = await companyPage.goto(subdomain, { waitUntil: "domcontentloaded", timeout: 10000 });
              if ((resp?.status() ?? 0) < 400) { externalApplyUrl = companyPage.url(); break; }
            } catch { continue; }
          }
        }
        if (!externalApplyUrl) externalApplyUrl = base;
      }
    }
  } catch (e: any) {
    console.log(`     ⚠️ Company page error: ${e.message?.split("\n")[0]}`);
  } finally {
    await companyPage.close().catch(() => {});
  }

  if (!externalApplyUrl) {
    return { result: "no-easy-apply", note: "No Easy Apply, no external Apply, no company careers page found" };
  }

  console.log(`  🌐 Company careers page → ${externalApplyUrl.substring(0, 80)}`);
  const absUrl = externalApplyUrl.startsWith("http")
    ? externalApplyUrl
    : `https://www.linkedin.com${externalApplyUrl}`;
  const { result, note } = await applyExternal(page, absUrl, job);
  return { result: result === "applied" ? "applied" : "no-easy-apply", note };
}

// ── Main ──────────────────────────────────────────────────────────────────────

(async () => {
  console.log("🤖 LinkedIn Easy Apply Bot — Vash C. Puno");
  console.log("===========================================");
  console.log(`📋 Reading jobs from: ${RESULTS_FILE}`);

  const jobs = parseResultsMd(RESULTS_FILE);
  console.log(`📊 Found ${jobs.length} listings to process\n`);

  const log = loadLog();
  const alreadyAppliedLinks = new Set(
    log.filter(l => l.status === "applied").map(l => l.link)
  );
  const appliedCount = alreadyAppliedLinks.size;
  console.log(`📁 Prior applications in log: ${appliedCount}`);
  console.log(`🎯 Target: up to ${MAX_APPLY} total applications\n`);

  if (appliedCount >= MAX_APPLY) {
    console.log(`✅ Already reached ${MAX_APPLY} applications. Nothing to do.`);
    process.exit(0);
  }

  // Pick browser
  const browserChoice = await pickBrowser();

  // Kill ALL running instances, wait until fully gone
  const procName = browserChoice.exe.includes("msedge") ? "msedge" : "chrome";
  try {
    const { execSync } = await import("child_process");
    for (let attempt = 0; attempt < 5; attempt++) {
      const procs = execSync(`tasklist /FI "IMAGENAME eq ${procName}.exe" /NH 2>nul`, { encoding: "utf-8" });
      if (!procs.toLowerCase().includes(procName)) break;
      console.log(`⚠️  Killing ${browserChoice.label} (attempt ${attempt + 1})...`);
      execSync(`taskkill /F /IM ${procName}.exe /T 2>nul`, { stdio: "ignore" });
      await new Promise(r => setTimeout(r, 2000));
    }
    await new Promise(r => setTimeout(r, 1500));
  } catch {}

  const contextOpts = {
    executablePath: browserChoice.exe,
    headless: false,
    ignoreDefaultArgs: ["--enable-automation", "--no-sandbox"],
    args: ["--start-maximized", "--no-first-run", "--no-default-browser-check", "--disable-infobars", "--disable-notifications"],
    viewport: null as null,
    userAgent: browserChoice.exe.includes("msedge")
      ? "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 Edg/124.0.0.0"
      : "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    locale: "en-PH",
    timezoneId: "Asia/Manila",
  };

  const launchBrowser = async () => {
    // Clean up stale lock files that prevent Edge from opening the profile cleanly
    const profileDir = browserChoice.profile;
    for (const lockFile of ["lockfile", "SingletonLock", "SingletonSocket"]) {
      try {
        const { unlinkSync } = await import("fs");
        unlinkSync(require("path").join(profileDir, lockFile));
      } catch {}
    }
    const ctx: BrowserContext = await chromium.launchPersistentContext(profileDir, contextOpts);
    await ctx.addInitScript(STEALTH_SCRIPT);
    // Ensure we have at least one live page
    if (ctx.pages().length === 0) await ctx.newPage();
    return ctx;
  };

  console.log(`🚀 Launching ${browserChoice.label} with real profile...`);
  let context: BrowserContext = await launchBrowser();
  let page = context.pages()[0] ?? await context.newPage();
  // Brief health check — ensure page is alive
  await page.evaluate(() => true).catch(async () => {
    page = await context.newPage();
  });

  // ── Confirm LinkedIn login ──────────────────────────────────────────────────
  console.log("🔐 Checking LinkedIn login status...");
  await page.goto("https://www.linkedin.com/feed/", { waitUntil: "domcontentloaded", timeout: 20000 });
  await delay(2000, 3000);
  const feedUrl = page.url();
  if (feedUrl.includes("/login") || feedUrl.includes("/checkpoint")) {
    console.log("❌ Not logged in to LinkedIn! Please log in manually in the browser window.");
    console.log("⏳ Waiting 60 seconds for you to log in...");
    await page.waitForURL(u => u.includes("/feed"), { timeout: 60000 }).catch(() => {});
    const afterUrl = page.url();
    if (!afterUrl.includes("/feed")) {
      console.log("⚠️  Still not on feed. Proceeding anyway — some jobs may fail.");
    } else {
      console.log("✅ Logged in!\n");
    }
  } else {
    console.log("✅ Logged in to LinkedIn\n");
  }
  await delay(1000, 2000);

  // ── Process each job ────────────────────────────────────────────────────────

  let sessionApplied = 0;
  let sessionSkipped = 0;
  let sessionFailed = 0;
  let sessionManual = 0;

  for (let i = 0; i < jobs.length; i++) {
    const job = jobs[i];
    const totalApplied = appliedCount + sessionApplied;

    if (totalApplied >= MAX_APPLY) {
      console.log(`\n🎉 Reached ${MAX_APPLY} applications! Stopping.`);
      break;
    }

    // Skip already applied
    if (alreadyAppliedLinks.has(job.link)) {
      console.log(`⏭️  [${i + 1}/${jobs.length}] Already applied — skipping: ${job.title}`);
      continue;
    }

    console.log(`\n📋 [${i + 1}/${jobs.length}] ${job.title} @ ${job.company}`);
    console.log(`   📁 ${job.category}`);
    console.log(`   🔗 ${job.link.substring(0, 80)}...`);
    console.log(`   🎯 Applied so far: ${totalApplied}/${MAX_APPLY}`);

    await delay(1500, 3000);

    let result: string, note: string;
    try {
      // Health check — ensure page is still alive
      await page.evaluate(() => true).catch(async () => {
        page = await context.newPage();
      });
      ({ result, note } = await applyToJob(page, job));
    } catch (e: any) {
      const msg = e.message?.split("\n")[0] ?? "unknown";
      // Browser context died — recreate it
      if (msg.includes("closed") || msg.includes("detached") || msg.includes("destroyed")) {
        console.log(`  ⚠️  Browser context died — restarting...`);
        try { await context.close().catch(() => {}); } catch {}
        await new Promise(r => setTimeout(r, 3000)); // wait before relaunch
        context = await launchBrowser();
        page = context.pages()[0] ?? await context.newPage();
        // Verify the new page is alive
        const alive = await page.evaluate(() => true).catch(() => false);
        if (!alive) page = await context.newPage();
        console.log(`  ✅ Browser context restarted`);
      }
      result = "failed";
      note = msg;
    }

    const logEntry: AppLog = {
      appliedAt: new Date().toISOString(),
      title: job.title,
      company: job.company,
      category: job.category,
      link: job.link,
      status: result === "applied" ? "applied"
            : result === "already-applied" ? "skipped-already-applied"
            : result === "no-easy-apply" ? "skipped-no-easy-apply"
            : "failed",
      note,
    };

    log.push(logEntry);
    saveLog(log);

    if (result === "applied") {
      sessionApplied++;
      alreadyAppliedLinks.add(job.link);
      console.log(`  ✅ APPLIED! (${totalApplied + 1}/${MAX_APPLY}) — ${note}`);
    } else if (result === "already-applied") {
      sessionSkipped++;
      console.log(`  ⏭️  Already applied — skipping`);
    } else if (result === "no-easy-apply") {
      sessionManual++;
      console.log(`  🔗 No Easy Apply — manual required (${note})`);
    } else {
      sessionFailed++;
      console.log(`  ❌ Failed — ${note}`);
    }

    // Organic delay between applications
    await delay(3000, 7000);
  }

  // ── Summary ──────────────────────────────────────────────────────────────────

  const totalApplied = appliedCount + sessionApplied;
  console.log("\n" + "=".repeat(50));
  console.log("🎯 SESSION SUMMARY");
  console.log("=".repeat(50));
  console.log(`✅ Applied this session:   ${sessionApplied}`);
  console.log(`⏭️  Skipped (no Easy Apply): ${sessionManual}`);
  console.log(`❌ Failed:                 ${sessionFailed}`);
  console.log(`📊 Total applied (all time): ${totalApplied}`);
  console.log(`📁 Log: ${LOG_FILE}`);

  // Print manual-apply jobs
  const manualJobs = log.filter(l => l.status === "skipped-no-easy-apply");
  if (manualJobs.length > 0) {
    console.log("\n📌 Jobs requiring manual application:");
    manualJobs.slice(-10).forEach(j => {
      console.log(`  - ${j.title} @ ${j.company}`);
      console.log(`    ${j.link.substring(0, 80)}`);
    });
  }

  console.log("\n✨ Browser left open for your review. Close it manually when done.");
})();
