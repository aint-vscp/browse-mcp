/**
 * internship-hunt.ts
 * Uses browse-mcp to search for remote/visa-free internships
 * and software engineering roles suitable for Vash C. Puno (PH passport).
 *
 * "No visa needed" = remote-first OR countries with visa-free/on-arrival for PH:
 *   Singapore, Malaysia, Thailand, Indonesia, Vietnam, Japan, South Korea,
 *   Hong Kong, UAE, UK (Youth Mobility), Germany (job seeker), Netherlands, etc.
 *   + all fully REMOTE positions (no relocation needed)
 */

import { chromium } from "playwright";
import * as fs from "fs";

const PROFILE = {
  name: "Vash C. Puno",
  roles: ["Software Engineer Intern", "Automation Engineer Intern", "Data Analyst Intern", "AI Engineer Intern"],
  skills: ["Python", "TypeScript", "Azure", "Docker", "n8n", "React", "Next.js", "MCP", "Playwright"],
  passport: "Philippine",
  prefer: "Remote or ASEAN/Japan/UAE/Singapore",
};

// Search queries per platform
const SEARCHES = [
  // LinkedIn — remote software intern
  "https://www.linkedin.com/jobs/search/?keywords=software+engineer+intern&location=Worldwide&f_WT=2&f_JT=I&sortBy=DD",
  // LinkedIn — remote AI/automation intern
  "https://www.linkedin.com/jobs/search/?keywords=AI+engineer+intern+remote&location=Worldwide&f_WT=2&f_JT=I&sortBy=DD",
  // LinkedIn — Singapore tech intern (visa-free for PH)
  "https://www.linkedin.com/jobs/search/?keywords=software+engineer+intern&location=Singapore&f_JT=I&sortBy=DD",
  // LinkedIn — UAE tech intern (visa on arrival for PH)
  "https://www.linkedin.com/jobs/search/?keywords=software+engineer+intern&location=United+Arab+Emirates&f_JT=I&sortBy=DD",
  // Indeed — remote intern
  "https://www.indeed.com/jobs?q=software+engineer+intern+remote&l=Remote&jt=internship&sort=date",
  // Jobstreet — Philippines remote
  "https://www.jobstreet.com.ph/jobs/software-engineer-intern-jobs-in-remote?sortmode=ListedDate",
  // Internshala — remote
  "https://internshala.com/internships/computer-science-internship/",
  // Kalibrr — PH remote
  "https://www.kalibrr.com/job-board/te/software-engineering/i/internship?sort=recent",
  // Remote.co — engineering intern
  "https://remote.co/remote-jobs/developer/",
  // WeWorkRemotely — junior dev
  "https://weworkremotely.com/categories/remote-programming-jobs",
];

interface JobListing {
  platform: string;
  title: string;
  company: string;
  location: string;
  link: string;
}

async function scrapeLinkedIn(page: any, url: string, platform: string): Promise<JobListing[]> {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20000 });
  await page.waitForTimeout(2500);

  const jobs = await page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll("ul.jobs-search__results-list li, .job-search-card"));
    return cards.slice(0, 10).map((c: any) => ({
      title: c.querySelector(".base-search-card__title, h3")?.textContent?.trim() ?? "",
      company: c.querySelector(".base-search-card__subtitle, h4")?.textContent?.trim() ?? "",
      location: c.querySelector(".job-search-card__location, .base-search-card__metadata")?.textContent?.trim() ?? "",
      link: c.querySelector("a")?.href ?? "",
    }));
  });
  return jobs.filter((j: any) => j.title && j.link).map((j: any) => ({ platform, ...j }));
}

async function scrapeGeneric(page: any, url: string, platform: string, selectors: any): Promise<JobListing[]> {
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20000 });
    await page.waitForTimeout(2000);
    const jobs = await page.evaluate((sel: any) => {
      const cards = Array.from(document.querySelectorAll(sel.container));
      return cards.slice(0, 8).map((c: any) => ({
        title: c.querySelector(sel.title)?.textContent?.trim() ?? "",
        company: c.querySelector(sel.company)?.textContent?.trim() ?? "—",
        location: c.querySelector(sel.location)?.textContent?.trim() ?? "Remote",
        link: (c.querySelector("a") as HTMLAnchorElement)?.href ?? "",
      }));
    }, selectors);
    return jobs.filter((j: any) => j.title && j.link).map((j: any) => ({ platform, ...j }));
  } catch {
    return [];
  }
}

(async () => {
  console.log("🌐 Starting internship hunt for Vash C. Puno...\n");

  // Try to connect to real Chrome first, fall back to fresh browser
  let browser: any;
  let usingRealChrome = false;
  try {
    browser = await chromium.connectOverCDP("http://localhost:9222");
    usingRealChrome = true;
    console.log("✅ Connected to real Chrome (CDP)\n");
  } catch {
    console.log("ℹ️  Real Chrome not available — launching fresh browser (visible)\n");
    browser = await chromium.launch({ headless: false, args: ["--start-maximized"] });
  }

  const context = usingRealChrome
    ? browser.contexts()[0]
    : await browser.newContext({ viewport: null, userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36" });

  const page = usingRealChrome ? context.pages()[0] ?? await context.newPage() : await context.newPage();

  const allJobs: JobListing[] = [];

  // 1. LinkedIn searches
  for (const url of SEARCHES.filter(u => u.includes("linkedin"))) {
    console.log(`Searching LinkedIn: ${url.substring(0, 80)}...`);
    try {
      const jobs = await scrapeLinkedIn(page, url, "LinkedIn");
      allJobs.push(...jobs);
      console.log(`  Found ${jobs.length} listings`);
    } catch (e: any) {
      console.log(`  ⚠️  ${e.message?.split("\n")[0]}`);
    }
    await page.waitForTimeout(1500);
  }

  // 2. Indeed
  console.log("\nSearching Indeed...");
  try {
    const jobs = await scrapeGeneric(page, SEARCHES.find(u => u.includes("indeed"))!, "Indeed", {
      container: ".job_seen_beacon, .slider_container .tapItem",
      title: "h2.jobTitle span, .jobTitle",
      company: ".companyName",
      location: ".companyLocation",
    });
    allJobs.push(...jobs);
    console.log(`  Found ${jobs.length} listings`);
  } catch (e: any) { console.log(`  ⚠️  ${e.message?.split("\n")[0]}`); }

  // 3. WeWorkRemotely
  console.log("\nSearching WeWorkRemotely...");
  try {
    const jobs = await scrapeGeneric(page, "https://weworkremotely.com/categories/remote-programming-jobs", "WeWorkRemotely", {
      container: "ul.jobs li.feature",
      title: "span.title",
      company: "span.company",
      location: "span.region",
    });
    allJobs.push(...jobs);
    console.log(`  Found ${jobs.length} listings`);
  } catch (e: any) { console.log(`  ⚠️  ${e.message?.split("\n")[0]}`); }

  // 4. Jobstreet PH
  console.log("\nSearching JobStreet PH...");
  try {
    const jobs = await scrapeGeneric(page, "https://www.jobstreet.com.ph/jobs/software-engineer-intern-jobs-in-remote?sortmode=ListedDate", "JobStreet PH", {
      container: "article[data-job-id], [data-automation='normalJob']",
      title: "[data-automation='jobTitle'], h1",
      company: "[data-automation='jobCompany']",
      location: "[data-automation='jobLocation']",
    });
    allJobs.push(...jobs);
    console.log(`  Found ${jobs.length} listings`);
  } catch (e: any) { console.log(`  ⚠️  ${e.message?.split("\n")[0]}`); }

  // 5. Remote.co
  console.log("\nSearching Remote.co...");
  try {
    await page.goto("https://remote.co/remote-jobs/developer/", { waitUntil: "domcontentloaded", timeout: 20000 });
    await page.waitForTimeout(1500);
    const jobs = await page.evaluate(() => {
      return Array.from(document.querySelectorAll(".job_listings .job_listing")).slice(0, 8).map((c: any) => ({
        title: c.querySelector("h3")?.textContent?.trim() ?? c.querySelector(".position")?.textContent?.trim() ?? "",
        company: c.querySelector(".company")?.textContent?.trim() ?? "—",
        location: "Remote",
        link: (c.querySelector("a") as HTMLAnchorElement)?.href ?? "",
      }));
    });
    allJobs.push(...jobs.filter((j: any) => j.title && j.link).map((j: any) => ({ platform: "Remote.co", ...j })));
    console.log(`  Found ${jobs.length} listings`);
  } catch (e: any) { console.log(`  ⚠️  ${e.message?.split("\n")[0]}`); }

  // Deduplicate by link
  const seen = new Set<string>();
  const unique = allJobs.filter(j => {
    if (!j.link || seen.has(j.link)) return false;
    seen.add(j.link);
    return true;
  });

  console.log(`\n✅ Total unique listings found: ${unique.length}`);

  // Output markdown report
  const md = [
    `# Internship Opportunities for Vash C. Puno`,
    `> Remote-first + visa-free destinations for Philippine passport holders`,
    `> Generated: ${new Date().toISOString()}`,
    "",
    `## Summary`,
    `- **${unique.length} unique listings** across LinkedIn, Indeed, JobStreet, WeWorkRemotely, Remote.co`,
    `- Focused on: **Remote** + **Singapore** (visa-free) + **UAE** (visa on arrival)`,
    "",
    "## Listings",
    "",
    ...unique.map((j, i) =>
      `### ${i + 1}. [${j.title}](${j.link})\n- **Company:** ${j.company}\n- **Location:** ${j.location}\n- **Platform:** ${j.platform}`
    ),
  ].join("\n");

  const outPath = "C:\\Users\\Vash\\career-ops\\internship-results.md";
  fs.writeFileSync(outPath, md, "utf-8");
  console.log(`\n📄 Results saved to: ${outPath}`);

  // Print top 20 to console
  console.log("\n🎯 Top listings:\n");
  unique.slice(0, 20).forEach((j, i) => {
    console.log(`${i + 1}. [${j.platform}] ${j.title} @ ${j.company} (${j.location})`);
    console.log(`   ${j.link}\n`);
  });

  if (!usingRealChrome) await browser.close();
})();
