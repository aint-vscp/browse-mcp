# browse-mcp

> AI-automatable browser skill via [Model Context Protocol (MCP)](https://modelcontextprotocol.io) — powered by Playwright.

Give any AI agent a real browser. Navigate pages, click buttons, fill forms, take screenshots, extract content, run JavaScript — all as MCP tools. Works headless by default, switchable to visible mode on demand.

Part of **The Pieza** toolset. Integrates directly into **Nexus** as a browser worker.

---

## Tools (13)

| Tool | Description |
|------|-------------|
| `browser_navigate` | Navigate to URL — returns title, final URL, HTTP status |
| `browser_screenshot` | Capture viewport or full page as base64 PNG |
| `browser_click` | Click by CSS selector or visible text |
| `browser_type` | Clear + type text into a field (with optional Enter) |
| `browser_fill` | Set input/select value directly (instant) |
| `browser_scroll` | Scroll by pixel delta or scroll to element |
| `browser_extract` | Extract text / HTML / markdown from page or element |
| `browser_get_links` | Get all `<a href>` links on the page |
| `browser_eval` | Execute JavaScript in the page context |
| `browser_show` | Reopen browser in **visible** mode (watch it work) |
| `browser_close` | Close browser and reset session |
| `browser_new_tab` | Open a new tab (optionally navigate) |
| `browser_status` | Get session status: active, headless, current URL |

---

## Quick Start

```bash
git clone https://github.com/aint-vscp/browse-mcp
cd browse-mcp
npm install
npx playwright install chromium
npm run build
```

### Test it
```bash
npm run inspect   # Opens MCP Inspector UI
```

---

## Claude Desktop Integration

Add to `%APPDATA%\Claude\claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "browse": {
      "command": "node",
      "args": ["C:/Users/Vash/Documents/github/browse-mcp/dist/index.js"]
    }
  }
}
```

Restart Claude Desktop. You'll see the browser tools available in every conversation.

---

## Copilot / VS Code MCP Integration

Add to `.vscode/mcp.json` in your workspace:

```json
{
  "servers": {
    "browse": {
      "type": "stdio",
      "command": "node",
      "args": ["C:/Users/Vash/Documents/github/browse-mcp/dist/index.js"]
    }
  }
}
```

---

## Nexus Integration (The Pieza)

Inside a Nexus worker, spawn browse-mcp as an MCP client:

```ts
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const transport = new StdioClientTransport({
  command: "node",
  args: ["../browse-mcp/dist/index.js"],
});

const browser = new Client({ name: "nexus-worker", version: "1.0.0" });
await browser.connect(transport);

// Navigate
const result = await browser.callTool({
  name: "browser_navigate",
  arguments: { url: "https://example.com" },
});

// Screenshot
const shot = await browser.callTool({
  name: "browser_screenshot",
  arguments: { full_page: true },
});
```

---

## Custom Agent / OpenAI Function Calling

Convert the MCP tool schema to OpenAI function format:

```ts
// List tools from MCP server, map to OpenAI tools
const { tools } = await client.listTools();
const openaiTools = tools.map(t => ({
  type: "function",
  function: {
    name: t.name,
    description: t.description,
    parameters: t.inputSchema,
  }
}));
```

Then route `tool_calls` back to `client.callTool(...)`.

---

## Architecture

```
browse-mcp/
├── src/
│   ├── index.ts          ← MCP stdio server (13 tools registered)
│   ├── browser.ts        ← Playwright singleton, headless/headed toggle
│   └── tools/
│       ├── navigate.ts   ← browser_navigate
│       ├── screenshot.ts ← browser_screenshot
│       ├── interact.ts   ← browser_click, browser_type, browser_fill, browser_scroll
│       ├── extract.ts    ← browser_extract, browser_get_links, browser_eval
│       └── control.ts    ← browser_show, browser_close, browser_new_tab, browser_status
└── dist/                 ← compiled output (run: npm run build)
```

**Stack:** Node.js 22+ · TypeScript · Playwright (Chromium) · `@modelcontextprotocol/sdk` · zod

---

## By

**Vash C. Puno** — [vscp.dev](https://vscp.dev) · [The Pieza](https://thepieza.com)
