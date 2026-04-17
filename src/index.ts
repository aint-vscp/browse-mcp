#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { navigateSchema, navigate } from "./tools/navigate.js";
import { screenshotSchema, screenshot } from "./tools/screenshot.js";
import { clickSchema, click, typeSchema, type_, fillSchema, fill, scrollSchema, scroll } from "./tools/interact.js";
import { extractSchema, extract, getLinksSchema, getLinks, evalSchema, evalJs } from "./tools/extract.js";
import { connectSchema, connect, showSchema, show, closeSchema, close, newTabSchema, openNewTab, statusSchema, status } from "./tools/control.js";

const server = new McpServer({
  name: "browse-mcp",
  version: "1.0.0",
});

// ── Navigation ────────────────────────────────────────────────────────────────

server.tool(
  "browser_navigate",
  "Navigate the browser to a URL. Returns page title, final URL, and HTTP status.",
  navigateSchema.shape,
  async (input) => {
    const result = await navigate(input as any);
    return { content: [{ type: "text", text: result }] };
  }
);

// ── Screenshot ────────────────────────────────────────────────────────────────

server.tool(
  "browser_screenshot",
  "Take a screenshot of the current page or a specific element. Returns base64 PNG image data.",
  screenshotSchema.shape,
  async (input) => {
    const result = await screenshot(input as any);
    const parsed = JSON.parse(result);
    return {
      content: [
        {
          type: "image",
          data: parsed.data,
          mimeType: "image/png",
        } as any,
        {
          type: "text",
          text: `Screenshot taken. URL: ${parsed.url}`,
        },
      ],
    };
  }
);

// ── Interaction ───────────────────────────────────────────────────────────────

server.tool(
  "browser_click",
  "Click an element on the page by CSS selector or visible text.",
  clickSchema.shape,
  async (input) => {
    const result = await click(input as any);
    return { content: [{ type: "text", text: result }] };
  }
);

server.tool(
  "browser_type",
  "Type text into an input field. Clears the field first. Optionally presses Enter.",
  typeSchema.shape,
  async (input) => {
    const result = await type_(input as any);
    return { content: [{ type: "text", text: result }] };
  }
);

server.tool(
  "browser_fill",
  "Instantly set a value in an input/textarea/select element (no keystroke simulation).",
  fillSchema.shape,
  async (input) => {
    const result = await fill(input as any);
    return { content: [{ type: "text", text: result }] };
  }
);

server.tool(
  "browser_scroll",
  "Scroll the page by pixel delta, or scroll to a specific element.",
  scrollSchema.shape,
  async (input) => {
    const result = await scroll(input as any);
    return { content: [{ type: "text", text: result }] };
  }
);

// ── Extraction ────────────────────────────────────────────────────────────────

server.tool(
  "browser_extract",
  "Extract text, HTML, or markdown content from the page or a specific element.",
  extractSchema.shape,
  async (input) => {
    const result = await extract(input as any);
    return { content: [{ type: "text", text: result }] };
  }
);

server.tool(
  "browser_get_links",
  "Get all hyperlinks on the current page, with their href and visible text.",
  getLinksSchema.shape,
  async (input) => {
    const result = await getLinks(input as any);
    return { content: [{ type: "text", text: result }] };
  }
);

server.tool(
  "browser_eval",
  "Execute arbitrary JavaScript in the page context and return the result.",
  evalSchema.shape,
  async (input) => {
    const result = await evalJs(input as any);
    return { content: [{ type: "text", text: result }] };
  }
);

// ── Control ───────────────────────────────────────────────────────────────────

server.tool(
  "browser_connect",
  "Connect to the user's REAL Chrome browser via Chrome DevTools Protocol (CDP). First launch Chrome with --remote-debugging-port=9222. This lets the AI use your existing Chrome session with all your cookies, logins, and extensions.",
  connectSchema.shape,
  async (input) => {
    const result = await connect(input as any);
    return { content: [{ type: "text", text: result }] };
  }
);

server.tool(
  "browser_show",
  "Switch the browser to visible (headed) mode so you can watch the automation.",
  showSchema.shape,
  async () => {
    const result = await show();
    return { content: [{ type: "text", text: result }] };
  }
);

server.tool(
  "browser_close",
  "Close the browser and reset the session. Next action will open a fresh browser.",
  closeSchema.shape,
  async () => {
    const result = await close();
    return { content: [{ type: "text", text: result }] };
  }
);

server.tool(
  "browser_new_tab",
  "Open a new browser tab, optionally navigating to a URL.",
  newTabSchema.shape,
  async (input) => {
    const result = await openNewTab(input as any);
    return { content: [{ type: "text", text: result }] };
  }
);

server.tool(
  "browser_status",
  "Get current browser session status: active, headless mode, and current URL.",
  statusSchema.shape,
  async () => {
    const result = await status();
    return { content: [{ type: "text", text: result }] };
  }
);

// ── Start ─────────────────────────────────────────────────────────────────────

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // stderr so it doesn't pollute the MCP stdio stream
  process.stderr.write("browse-mcp server started (stdio)\n");
}

main().catch((err) => {
  process.stderr.write(`Fatal: ${err}\n`);
  process.exit(1);
});
