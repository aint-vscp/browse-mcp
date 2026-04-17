import { z } from "zod";
import { getPage } from "../browser.js";

// ── browser_click ─────────────────────────────────────────────────────────────

export const clickSchema = z.object({
  selector: z.string().optional().describe("CSS selector of the element to click"),
  text: z.string().optional().describe("Visible text of the element to click"),
});

export async function click(input: z.infer<typeof clickSchema>): Promise<string> {
  const page = await getPage();
  if (!input.selector && !input.text) {
    throw new Error("Provide either 'selector' or 'text'");
  }

  const locator = input.text
    ? page.getByText(input.text, { exact: false }).first()
    : page.locator(input.selector!).first();

  await locator.waitFor({ state: "visible", timeout: 10000 });
  await locator.click();
  return `Clicked: ${input.text ?? input.selector}`;
}

// ── browser_type ──────────────────────────────────────────────────────────────

export const typeSchema = z.object({
  selector: z.string().describe("CSS selector of the input/textarea element"),
  text: z.string().describe("Text to type (clears existing value first)"),
  press_enter: z
    .boolean()
    .optional()
    .default(false)
    .describe("Press Enter after typing"),
});

export async function type_(input: z.infer<typeof typeSchema>): Promise<string> {
  const page = await getPage();
  const locator = page.locator(input.selector).first();
  await locator.waitFor({ state: "visible", timeout: 10000 });
  await locator.clear();
  await locator.type(input.text, { delay: 30 });
  if (input.press_enter) await page.keyboard.press("Enter");
  return `Typed "${input.text}" into ${input.selector}${input.press_enter ? " + Enter" : ""}`;
}

// ── browser_fill ──────────────────────────────────────────────────────────────

export const fillSchema = z.object({
  selector: z.string().describe("CSS selector of the input/textarea/select element"),
  value: z.string().describe("Value to set directly (instant, no keystroke simulation)"),
});

export async function fill(input: z.infer<typeof fillSchema>): Promise<string> {
  const page = await getPage();
  const locator = page.locator(input.selector).first();
  await locator.waitFor({ state: "attached", timeout: 10000 });
  await locator.fill(input.value);
  return `Filled ${input.selector} with "${input.value}"`;
}

// ── browser_scroll ────────────────────────────────────────────────────────────

export const scrollSchema = z.object({
  selector: z
    .string()
    .optional()
    .describe("CSS selector to scroll to. Omit to scroll the page."),
  x: z.number().optional().default(0).describe("Horizontal scroll delta in pixels"),
  y: z.number().optional().default(500).describe("Vertical scroll delta in pixels"),
});

export async function scroll(input: z.infer<typeof scrollSchema>): Promise<string> {
  const page = await getPage();
  if (input.selector) {
    const locator = page.locator(input.selector).first();
    await locator.scrollIntoViewIfNeeded();
    return `Scrolled to ${input.selector}`;
  }
  await page.mouse.wheel(input.x ?? 0, input.y ?? 500);
  return `Scrolled by (${input.x ?? 0}, ${input.y ?? 500})`;
}
