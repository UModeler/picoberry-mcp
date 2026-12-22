#!/usr/bin/env node
/** PicoBerry MCP server over stdio — runs on the user's machine with their API key. */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { PicoBerryClient } from "./client.js";
import { createPicoBerryServer } from "./server.js";

const API_KEY = process.env.PICOBERRY_API_KEY;
// Default to the documented, branded host. `saas-api.umodeler.com` serves the
// same API and was the previous default, but it appears in no public doc — a
// registry install that omits PICOBERRY_API_BASE (it is optional) would have
// been silently pinned to a hostname nobody could look up, and would break the
// day that host is retired.
const API_BASE =
  process.env.PICOBERRY_API_BASE?.replace(/\/+$/, "") ??
  "https://api.picoberry.ai";

if (!API_KEY) {
  console.error(
    "[picoberry-mcp] Missing PICOBERRY_API_KEY.\n" +
      "  Create a key at https://picoberry.ai → Profile → API Keys, then set it in\n" +
      '  your MCP config env, e.g. { "env": { "PICOBERRY_API_KEY": "pb_live_..." } }.',
  );
  process.exit(1);
}

const client = new PicoBerryClient(API_KEY, API_BASE);

/* --------------------------------- Boot -------------------------------- */

async function main() {
  await createPicoBerryServer(client).connect(new StdioServerTransport());
  // stdout is the MCP transport — all logging must go to stderr.
  console.error(`[picoberry-mcp] connected · base=${API_BASE}`);
}

main().catch((e) => {
  console.error("[picoberry-mcp] fatal:", e);
  process.exit(1);
});
