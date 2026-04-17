import { z } from "zod";
import { getPage } from "../browser.js";

// ── browser_extract ───────────────────────────────────────────────────────────

export const extractSchema = z.object({
  selector: z
    .string()
    .optional()
    .describe("CSS selector to extract from. Omit for full page body text."),
  format: z
    .enum(["text", "html", "markdown"])
    .optional()
    .default("text")
    .describe("Output format: text (default), html, or simplified markdown"),
});

export async function extract(
  input: z.infer<typeof extractSchema>
): Promise<string> {
  const page = await getPage();
  const target = input.selector ? page.locator(input.selector).first() : page.locator("body");

  let result: string;
  if (input.format === "html") {
    result = await target.innerHTML();
  } else if (input.format === "markdown") {
    // Simplified markdown: convert common tags
    const html = await target.innerHTML();
    result = html
      .replace(/<h[1-6][^>]*>(.*?)<\/h[1-6]>/gi, "\n## $1\n")
      .replace(/<li[^>]*>(.*?)<\/li>/gi, "\n- $1")
      .replace(/<p[^>]*>(.*?)<\/p>/gi, "\n$1\n")
      .replace(/<a[^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/gi, "[$2]($1)")
      .replace(/<strong[^>]*>(.*?)<\/strong>/gi, "**$1**")
      .replace(/<em[^>]*>(.*?)<\/em>/gi, "_$1_")
      .replace(/<[^>]+>/g, "")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&nbsp;/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  } else {
    result = await target.innerText();
  }

  return JSON.stringify({
    url: page.url(),
    selector: input.selector ?? "body",
    format: input.format,
    content: result,
    length: result.length,
  });
}

// ── browser_get_links ─────────────────────────────────────────────────────────

export const getLinksSchema = z.object({
  selector: z
    .string()
    .optional()
    .default("a")
    .describe("CSS selector to scope link search. Defaults to all <a> tags."),
  include_text: z
    .boolean()
    .optional()
    .default(true)
    .describe("Include link visible text"),
});

export async function getLinks(
  input: z.infer<typeof getLinksSchema>
): Promise<string> {
  const page = await getPage();
  const links = await page.evaluate((sel: string) => {
    return Array.from(document.querySelectorAll(sel))
      .map((el) => ({
        href: (el as HTMLAnchorElement).href,
        text: (el as HTMLElement).innerText?.trim() ?? "",
      }))
      .filter((l) => l.href && !l.href.startsWith("javascript:"));
  }, input.selector ?? "a");

  return JSON.stringify({ url: page.url(), count: links.length, links });
}

// ── browser_eval ──────────────────────────────────────────────────────────────

export const evalSchema = z.object({
  script: z
    .string()
    .describe("JavaScript expression or IIFE to evaluate in the page context"),
});

export async function evalJs(
  input: z.infer<typeof evalSchema>
): Promise<string> {
  const page = await getPage();
  const result = await page.evaluate(input.script);
  return JSON.stringify({
    url: page.url(),
    result: result ?? null,
  });
}
