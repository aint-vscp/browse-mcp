import { z } from "zod";
import { getPage } from "../browser.js";

export const navigateSchema = z.object({
  url: z.string().describe("Full URL to navigate to (include https://)"),
  wait_until: z
    .enum(["load", "domcontentloaded", "networkidle", "commit"])
    .optional()
    .default("load")
    .describe("When to consider navigation complete"),
});

export async function navigate(
  input: z.infer<typeof navigateSchema>
): Promise<string> {
  const page = await getPage();
  const response = await page.goto(input.url, {
    waitUntil: input.wait_until,
    timeout: 30000,
  });
  const title = await page.title();
  const finalUrl = page.url();
  const status = response?.status() ?? 0;
  return JSON.stringify({ title, url: finalUrl, status });
}
