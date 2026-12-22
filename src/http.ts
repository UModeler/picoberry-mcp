/**
 * The hosted PicoBerry MCP server: answers one Streamable HTTP request. The backend
 * serves it at https://api.picoberry.ai/mcp; signing in, rate limits and origin checks
 * happen there, before this runs.
 *
 * Stateless — every request gets its own server and nothing is remembered between
 * them, so any instance can answer any request. Replies are plain JSON (no event
 * stream): no tool sends progress, and a stream would be buffered by compression.
 */
import type { IncomingMessage, ServerResponse } from "node:http";

import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

import { PicoBerryClient } from "./client.js";
import { createPicoBerryServer } from "./server.js";
import { VERSION } from "./version.js";

export interface HostedRequestOptions {
  /** The caller's credential; sent as the bearer token of every /v1 call. */
  token: string;
  /** Where /v1 answers. */
  apiBase: string;
  /** Extra headers for those /v1 calls. */
  headers?: Record<string, string>;
}

export async function handleMcpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  body: unknown,
  { token, apiBase, headers }: HostedRequestOptions,
): Promise<void> {
  const client = new PicoBerryClient(token, apiBase, {
    "User-Agent": `picoberry-mcp/${VERSION} (remote)`,
    ...headers,
  });
  const server = createPicoBerryServer(client, { remote: true });
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  // A client that hangs up must also end a wait_for_asset still polling for it.
  res.on("close", () => void server.close());
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}
