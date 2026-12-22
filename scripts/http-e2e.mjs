#!/usr/bin/env node
/**
 * Offline test of the hosted server (src/http.ts), loaded as CommonJS exactly like the
 * backend does, over real HTTP with the official client. Same rules as stub-e2e.mjs:
 * no key, no network, no generation. Takes ~3 s.
 */
import http from "node:http";
import { createRequire } from "node:module";
import { writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const { handleMcpRequest } = createRequire(import.meta.url)("../dist-cjs/http.js");

let failed = 0;
const check = (name, ok, got = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` — ${JSON.stringify(got)}`}`);
};
const listen = async (handler) => {
  const server = http.createServer(handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
};
const readBody = async (req) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : undefined;
};

const seen = [];
const api = await listen(async (req, res) => {
  const body = await readBody(req);
  seen.push({ url: req.url, headers: req.headers, body });
  const running = req.url.startsWith("/v1/assets/slow");
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ success: true, data: running ? { id: "slow", taskStatus: 1 } : { id: "a1", taskStatus: 0 } }));
});
const mcp = await listen(async (req, res) => {
  await handleMcpRequest(req, res, await readBody(req), {
    token: req.headers.authorization?.replace("Bearer ", "") ?? "",
    apiBase: api.url,
    headers: { "x-test-hop": "1" },
  });
});
const connect = async (token) => {
  const client = new Client({ name: "http-e2e", version: "0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(mcp.url), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  return client;
};
const secret = join(tmpdir(), `picoberry-http-e2e-${process.pid}.png`);
writeFileSync(secret, "\x89PNG server-side secret");

const a = await connect("token-a");
const b = await connect("token-b");
const { tools } = await a.listTools();
const props = Object.fromEntries(tools.map((t) => [t.name, Object.keys(t.inputSchema.properties ?? {})]));
check("15 tools", tools.length === 15, tools.length);
check("no tool takes a server file path", !Object.values(props).flat().some((p) => /path/.test(p)), props);
check("no description mentions image_path", !tools.some((t) => JSON.stringify(t).includes("image_path")));
check(
  "every tool has a title and explicit hints",
  tools.every((t) => t.title && ["readOnlyHint", "destructiveHint", "openWorldHint"].every((h) => typeof t.annotations[h] === "boolean")),
);
check("only delete_asset is destructive", tools.filter((t) => t.annotations.destructiveHint).map((t) => t.name).join() === "delete_asset");
check(
  "ChatGPT file input is declared where it exists",
  tools.every((t) => props[t.name].includes("image_file") === (t._meta?.["openai/fileParams"]?.[0] === "image_file")) && props.generate_3d_from_image.includes("image_file"),
);

const call = (client, name, args) => client.callTool({ name, arguments: args });
for (const [name, args] of [
  ["generate_3d_from_image", { image_path: secret }],
  ["generate_3d_from_image", { image_paths: [secret, secret] }],
  ["parts_board", { image_path: secret }],
]) {
  const before = seen.length;
  const r = await call(a, name, args);
  check(`${name}(${Object.keys(args)}) is refused and nothing is sent`, r.isError === true && seen.length === before, r);
}
for (const asset_id of ["../../etc/partnercode/a@x.edu/1", "../../auth/login?x=", "..", "../..", "a/../../../auth/me"]) {
  for (const name of ["get_asset", "wait_for_asset", "remesh", "texture", "animate", "download_asset", "delete_asset"]) {
    const before = seen.length;
    await call(a, name, { asset_id, ...(name === "wait_for_asset" ? { timeout_seconds: 1 } : {}) });
    const outside = seen.slice(before).filter((s) => !/^\/v1\/(assets\/)?/.test(s.url) || /\/auth|\/etc/.test(decodeURI(s.url)));
    if (outside.length) check(`${name}(${asset_id}) stays inside /v1`, false, outside.map((s) => s.url));
  }
}
check("no asset id reaches an address outside /v1", !seen.some((s) => !s.url.startsWith("/v1/")), seen.map((s) => s.url));
const file = { download_url: "https://files.example/a.png", file_id: "f1" };
await call(a, "generate_3d_from_image", { image_file: file });
check("attached file → imageUrl", seen.at(-1).body.imageUrl === file.download_url, seen.at(-1).body);
await call(a, "parts_board", { image_file: file });
check("parts_board attached file → imageUrl", seen.at(-1).body.imageUrl === file.download_url, seen.at(-1).body);

await Promise.all([call(a, "get_credits", {}), call(b, "get_credits", {})]);
const auth = seen.slice(-2).map((s) => s.headers.authorization).sort();
check("each caller's own token is used", auth.join() === "Bearer token-a,Bearer token-b", auth);
const h = seen.at(-1).headers;
check("identifies itself as remote", /^picoberry-mcp\/\d+\.\d+\.\d+ \(remote\)$/.test(h["user-agent"]) && h["x-test-hop"] === "1", h);

const stop = new AbortController();
const waiting = fetch(mcp.url, {
  method: "POST",
  signal: stop.signal,
  headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "wait_for_asset", arguments: { asset_id: "slow", poll_interval_seconds: 1 } } }),
}).catch(() => {});
await new Promise((r) => setTimeout(r, 1200));
stop.abort();
await waiting;
await new Promise((r) => setTimeout(r, 100));
const polls = seen.length;
await new Promise((r) => setTimeout(r, 1500));
check("a client that hangs up stops the polling", polls > 0 && seen.length === polls, [polls, seen.length]);

rmSync(secret);
await Promise.all([a.close(), b.close()]);
for (const s of [api, mcp]) (s.server.closeAllConnections(), s.server.close());
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
