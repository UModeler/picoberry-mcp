#!/usr/bin/env node
/**
 * Copies package.json's version into src/version.ts, so the MCP handshake, the
 * User-Agent the API sees and the published npm version can't drift apart (0.1.6
 * shipped announcing itself as 0.1.5). A generated constant, because the package is
 * built as both ESM and CommonJS and only ESM has import.meta.url to find the file.
 */
import { readFileSync, writeFileSync } from "node:fs";

const at = (path) => new URL(path, import.meta.url);
const { version } = JSON.parse(readFileSync(at("../package.json"), "utf8"));
writeFileSync(
  at("../src/version.ts"),
  "// Written by scripts/write-version.mjs on every build — edit package.json instead.\n" +
    `export const VERSION = ${JSON.stringify(version)};\n`,
);
