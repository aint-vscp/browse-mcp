import { z } from "zod";
import { getPage } from "../browser.js";

export const screenshotSchema = z.object({
  selector: z
    .string()
    .optional()
    .describe("CSS selector to screenshot a specific element. Omit for full page."),
  full_page: z
    .boolean()
    .optional()
    .default(false)
    .describe("Capture the full scrollable page (default: viewport only)"),
});

export async function screenshot(
  input: z.infer<typeof screenshotSchema>
): Promise<string> {
  const page = await getPage();
  let buffer: Buffer;

  if (input.selector) {
    const el = page.locator(input.selector).first();
    buffer = await el.screenshot({ type: "png" });
  } else {
    buffer = await page.screenshot({
      type: "png",
      fullPage: input.full_page,
    });
  }

  const base64 = buffer.toString("base64");
  return JSON.stringify({
    type: "image/png",
    data: base64,
    url: page.url(),
  });
}
