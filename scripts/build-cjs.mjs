#!/usr/bin/env node
/**
 * dist-cjs/ — the hosted entry (src/http.ts) as CommonJS, for the backend. Converts
 * file by file without looking at types: `tsc` already checked them for dist/, and
 * resolving the SDK's types a second time as CommonJS runs tsc out of memory.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

import ts from "typescript";

const at = (path) => new URL(`../${path}`, import.meta.url);
rmSync(at("dist-cjs"), { recursive: true, force: true });
mkdirSync(at("dist-cjs"));
writeFileSync(at("dist-cjs/package.json"), '{ "type": "commonjs" }\n');
for (const name of ["http", "server", "client", "version"]) {
  const { outputText } = ts.transpileModule(readFileSync(at(`src/${name}.ts`), "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  writeFileSync(at(`dist-cjs/${name}.js`), outputText);
}
