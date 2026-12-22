import * as fs from "fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UnreachConfig } from "../../src/lib/config.js";
import { EntryPointDetector } from "../../src/lib/entry-points.js";
import {
  createProject,
  namesIn,
  reviewReasons,
  scan,
  type ProjectFiles,
} from "./project.js";

const created: string[] = [];

async function analyze(files: ProjectFiles, config?: UnreachConfig) {
  const directory = createProject(files);
  created.push(directory);
  return namesIn(await scan(directory, config));
}

afterEach(() => {
  for (const directory of created.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe("exports", () => {
  it("reports inline exports that nothing imports", async () => {
    const found = await analyze({
      "src/index.ts": 'import { used } from "./lib"; used();',
      "src/lib.ts":
        "export function used() {}\nexport function dead() {}\nexport const deadConst = 1;\nexport class DeadClass {}",
    });
    expect(found.exports).toEqual(["dead", "deadConst", "DeadClass"]);
    expect(found.functions).toEqual([]);
  });

  it("counts named imports next to a default import", async () => {
    const found = await analyze({
      "src/index.ts": 'import main, { extra } from "./lib"; main(extra);',
      "src/lib.ts":
        "export default function main() {}\nexport const extra = 1;",
    });
    expect(found.exports).toEqual([]);
  });

  it("follows renamed and star re-exports through several barrels", async () => {
    const found = await analyze({
      "src/index.ts": 'import { publicName } from "./a"; publicName();',
      "src/a.ts": 'export { inner as publicName } from "./b";',
      "src/b.ts": 'export * from "./c";',
      "src/c.ts": "export function inner() {}\nexport function dead() {}",
    });
    expect(found.exports).toEqual(["dead"]);
    expect(found.files).toEqual([]);
  });

  it("follows export * as namespaces", async () => {
    const found = await analyze({
      "src/index.ts": 'import { tools } from "./a"; tools.run();',
      "src/a.ts": 'export * as tools from "./b";',
      "src/b.ts": "export function run() {}",
    });
    expect(found.exports).toEqual([]);
  });

  it("treats everything in a dynamically imported module as used", async () => {
    const found = await analyze({
      "src/index.ts":
        'export const load = () => import("./page"); export const all = (name: string) => import(`./locales/${name}.ts`);',
      "src/page.ts": "export const loader = 1; export default 2;",
      "src/locales/en.ts": "export default {};",
    });
    expect(found.exports).toEqual([]);
    expect(found.files).toEqual([]);
  });

  it("survives circular imports", async () => {
    const found = await analyze({
      "src/index.ts": 'import { a } from "./a"; a();',
      "src/a.ts": 'import { b } from "./b"; export const a = () => b;',
      "src/b.ts": 'export * from "./a"; export const b = 1;',
    });
    expect(found.exports).toEqual([]);
  });
});

describe("parsing", () => {
  it("parses casts and generic arrows in .ts files", async () => {
    const found = await analyze({
      "src/index.ts":
        'import { x } from "./x"; const id = <T>(v: T) => v; export const y = <string>id(x);',
      "src/x.ts": "export const x: unknown = 1;",
    });
    expect(found.files).toEqual([]);
    expect(found.exports).toEqual([]);
  });

  it("keeps the imports of a file with a syntax error", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const found = await analyze({
      "src/index.ts": 'import { x } from "./x";\nconst broken = {;',
      "src/x.ts": "export const x = 1;",
    });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    expect(found.files).toEqual([]);
    expect(found.exports).toEqual([]);
  });

  it("handles deeply nested expressions", async () => {
    const chain = Array.from({ length: 3000 }, (_, i) => `"${i}"`).join("+");
    const found = await analyze({
      "src/index.ts": `export const s = ${chain};`,
    });
    expect(found.files).toEqual([]);
  });

  it("reads imports from Vue components", async () => {
    const found = await analyze({
      "node_modules/.keep": "",
      "package.json": { dependencies: { vue: "3", dead: "1" } },
      "src/main.ts": 'import App from "./App.vue"; console.log(App);',
      "src/App.vue":
        '<script setup lang="ts">\nimport { createApp } from "vue";\nimport Card from "./Card.vue";\nimport { greet } from "./greet";\ncreateApp({});\n</script>\n<template><card>{{ greet() }}</card></template>',
      "src/Card.vue": "<template><p>hi</p></template>",
      "src/greet.ts": "export const greet = () => 1;",
    });
    expect(found.files).toEqual([]);
    expect(found.imports).toEqual([]);
    expect(found.packages).toEqual(["dead"]);
  });
});

describe("imports and variables", () => {
  it("reports a binding that the file never uses", async () => {
    const found = await analyze({
      "src/index.ts":
        'import { used, unused as renamed } from "./lib"; import type { T } from "./lib"; export const x: T = used; x.renamed;',
      "src/lib.ts":
        "export type T = any; export const used = 1; export const unused = 2;",
    });
    expect(found.imports).toEqual(["renamed"]);
  });

  it("does not report React when a file has JSX", async () => {
    const found = await analyze({
      "src/index.tsx":
        'import React from "react"; export const App = () => <div />;',
    });
    expect(found.imports).toEqual([]);
  });

  it("does not report JSON or asset imports", async () => {
    const found = await analyze({
      "src/index.ts":
        'import data from "./data.json"; import logo from "./logo.png"; export default [data, logo];',
      "src/data.json": "{}",
      "src/logo.png": "x",
    });
    expect(found.imports).toEqual([]);
    expect(found.assets).toEqual([]);
  });

  it("skips omitted, loop, and underscore variables", async () => {
    const found = await analyze({
      "src/index.ts":
        "const { secret, ...rest } = globalThis as any; const _skip = 1; for (const item of []) {} const dead = 1; export { rest };",
    });
    expect(found.variables).toEqual(["dead"]);
  });
});

describe("resolution", () => {
  it("resolves tsconfig paths, including from a file with comments", async () => {
    const found = await analyze({
      "tsconfig.json":
        '{\n  // alias\n  "compilerOptions": { "paths": { "@/*": ["./src/*"] }, },\n}',
      "src/index.ts": 'import { a } from "@/lib/a"; a();',
      "src/lib/a.ts": "export const a = () => {};",
    });
    expect(found.files).toEqual([]);
  });

  it("resolves .js, .jsx, and .mjs specifiers to TypeScript sources", async () => {
    const found = await analyze({
      "src/index.ts":
        'import { a } from "./a.js"; import { b } from "./b.jsx"; import { c } from "./c.mjs"; export default [a, b, c];',
      "src/a.ts": "export const a = 1;",
      "src/b.tsx": "export const b = 1;",
      "src/c.mts": "export const c = 1;",
    });
    expect(found.files).toEqual([]);
  });

  it("resolves imports between workspace packages", async () => {
    const found = await analyze({
      "package.json": { workspaces: ["packages/*"] },
      "packages/app/package.json": { name: "app", main: "src/index.ts" },
      "packages/app/src/index.ts":
        'import { button } from "@acme/ui/button"; button();',
      "packages/ui/package.json": { name: "@acme/ui", main: "src/index.ts" },
      "packages/ui/src/index.ts": "export {};",
      "packages/ui/src/button.ts": "export const button = () => {};",
    });
    expect(found.files).toEqual([]);
  });
});

describe("entry points", () => {
  it("maps build output to sources before the first build", async () => {
    const found = await analyze({
      "package.json": {
        main: "./dist/index.js",
        bin: { tool: "./dist/cli.js" },
      },
      "src/index.ts": "export {};",
      "src/cli.ts": 'import { run } from "./run"; run();',
      "src/run.ts": "export const run = () => {};",
    });
    expect(found.files).toEqual([]);
  });

  it("keeps every Next.js page and ignores loose files under app", async () => {
    const pages = Object.fromEntries(
      Array.from({ length: 15 }, (_, i) => [
        `app/p${i}/page.tsx`,
        "export default function Page() { return null; }",
      ]),
    );
    const found = await analyze({
      "package.json": { dependencies: { next: "15" } },
      ...pages,
      "app/p0/dead-helper.ts": "export const x = 1;",
    });
    expect(found.files).toEqual(["app/p0/dead-helper.ts"]);
  });

  it("starts at the VitePress config and theme", async () => {
    const directory = createProject({
      "package.json": { devDependencies: { vitepress: "2" } },
      ".vitepress/config.ts": "export default {};",
      ".vitepress/theme/index.ts": "export default {};",
    });
    created.push(directory);
    const entries = await new EntryPointDetector(directory).detectEntryPoints();
    expect(entries).toHaveLength(2);
  });

  it("counts code used only by tests without reporting the tests", async () => {
    const found = await analyze({
      "package.json": { devDependencies: { chai: "1" } },
      "src/index.ts": "export {};",
      "src/util.ts": "export const helper = 1;",
      "tests/util.test.ts":
        'import { expect } from "chai"; import { helper } from "../src/util"; const unusedInTest = 1; expect(helper);',
    });
    expect(found.files).toEqual([]);
    expect(found.packages).toEqual([]);
    expect(found.variables).toEqual([]);
  });

  it("treats files run by package scripts as entry points", async () => {
    const found = await analyze({
      "package.json": { scripts: { seed: "node scripts/seed.js" } },
      "src/index.ts": "export {};",
      "scripts/seed.js": "module.exports = 1;",
    });
    expect(found.files).toEqual([]);
  });
});

describe("packages and configs", () => {
  it("counts packages used by tools, styles, and config files", async () => {
    const found = await analyze({
      "node_modules/.keep": "",
      "package.json": {
        scripts: { check: "biome check ." },
        devDependencies: {
          "@biomejs/biome": "1",
          tailwindcss: "4",
          "eslint-plugin-react": "1",
          eslint: "9",
          typescript: "5",
          "dead-pkg": "1",
        },
      },
      ".eslintrc.json": '{ "plugins": ["react"] }',
      "src/index.ts": 'import "./app.css";',
      "src/app.css": '@import "tailwindcss";',
    });
    expect(found.packages).toEqual(["dead-pkg"]);
  });

  it("accepts standard package.json fields", async () => {
    const found = await analyze({
      "package.json": {
        module: "x",
        sideEffects: false,
        packageManager: "npm@10",
        madeUpField: 1,
      },
      "src/index.ts": "export {};",
    });
    expect(found.configs).toEqual(["madeUpField"]);
  });

  it("detects decorators before reporting experimentalDecorators", async () => {
    const found = await analyze({
      "tsconfig.json": { compilerOptions: { experimentalDecorators: true } },
      "src/index.ts": "declare const d: any; @d export class A {}",
    });
    expect(found.configs).toEqual([]);
  });

  it("does not crash on hostile package names", async () => {
    const found = await analyze({
      "node_modules/.keep": "",
      "package.json": {
        scripts: { "a(": "x" },
        dependencies: { "a(b": "1", "@(/[": "1" },
      },
      "src/index.ts": "export {};",
    });
    expect(found.packages).toHaveLength(2);
  });
});

describe("styles and assets", () => {
  it("finds class usage in expressions, helpers, modules, and @apply", async () => {
    const found = await analyze({
      "src/index.tsx":
        'import "./a.css"; import s from "./b.module.css"; import clsx from "clsx"; export const A = ({ size }: any) => <a className={clsx("on", { off: false }, `btn-${size}`)}><i className={s.innerPart} /></a>; export const map = { x: "mapped" };',
      "src/a.css":
        ".on{background:url(img.png)} .btn-lg{} .mapped{} .applied{} .dead{} .x-user{@apply applied;} /* .commented{} */",
      "src/b.module.css": ".inner-part{} .dead-part{}",
    });
    expect(found.classes).toEqual(["dead", "x-user", "dead-part"]);
  });

  it("reports images that nothing references", async () => {
    const found = await analyze({
      "src/index.ts": 'import "./a.css"; export const u = "/img/named.png";',
      "src/a.css": ".x{background:url(./bg.png)}",
      "src/bg.png": "x",
      "src/img/named.png": "x",
      "src/orphan.png": "x",
      "public/served.png": "x",
    });
    expect(found.assets).toEqual(["src/orphan.png"]);
  });
});

describe("ignore patterns", () => {
  it("matches files relative to the project root", async () => {
    const found = await analyze(
      {
        "src/index.ts": 'import { a } from "./legacy/a"; a;',
        "src/legacy/a.ts": "export const a = 1; export const dead = 2;",
        "src/legacy/deep/b.ts": "export {};",
        "src/other.ts": "export {};",
      },
      { ignore: { files: ["src/legacy/**"] } },
    );
    expect(found.files).toEqual(["src/other.ts"]);
    expect(found.exports).toEqual([]);
  });

  it("matches exports by file pattern", async () => {
    const found = await analyze(
      {
        "src/index.ts": 'import { a } from "./a"; a;',
        "src/a.ts": "export const a = 1; export const dead = 2;",
      },
      { ignore: { exports: ["**/a.ts"] } },
    );
    expect(found.exports).toEqual([]);
  });
});

async function investigate(files: ProjectFiles, config?: UnreachConfig) {
  const directory = createProject(files);
  created.push(directory);
  const result = await scan(directory, config);
  return { result, sure: namesIn(result), reasons: reviewReasons(result) };
}

describe("symbols", () => {
  it("reports code that only unused code needs", async () => {
    const { result, sure } = await investigate({
      "src/index.ts": 'import { used } from "./a"; used();',
      "src/a.ts":
        'import { deep } from "./b"; export function used() {} export function dead() { helper(); return deep(); } function helper() {}',
      "src/b.ts": "export function deep() {}",
    });
    expect(sure.exports).toEqual(["dead", "deep"]);
    expect(sure.functions).toEqual(["helper"]);
    expect(result.unusedExports[1].reason).toBe(
      "only used by other unused code",
    );
  });

  it("follows members of a namespace import", async () => {
    const { sure } = await investigate({
      "src/index.ts":
        'import * as a from "./a"; import * as b from "./b"; import * as c from "./c"; a.one(); console.log(b); const { x } = c; x;',
      "src/a.ts": "export const one = () => {}; export const two = 2;",
      "src/b.ts": "export const kept = 1;",
      "src/c.ts": "export const x = 1; export const y = 2;",
    });
    expect(sure.exports).toEqual(["two", "y"]);
  });

  it("follows members taken from dynamic imports", async () => {
    const { sure } = await investigate({
      "src/index.ts":
        'async function go() { const { a } = await import("./a"); const b = await import("./b"); b.x(); import("./c").then((m) => m.z); (await import("./d")).q; return import("./e"); } go(); const L = lazy(() => import("./f")); console.log(L);',
      "src/a.ts": "export const a = 1; export const a2 = 1;",
      "src/b.ts": "export const x = () => 1; export const x2 = 1;",
      "src/c.ts": "export const z = 1; export const z2 = 1;",
      "src/d.ts": "export const q = 1; export const q2 = 1;",
      "src/e.ts": "export const all = 1;",
      "src/f.ts": "export default 1; export const f2 = 1;",
    });
    expect(sure.exports).toEqual(["a2", "x2", "z2", "q2", "f2"]);
  });

  it("tells shadowed names apart", async () => {
    const { sure } = await investigate({
      "src/index.ts":
        'import { value } from "./a"; import { other } from "./a"; function f(value: number) { const other = 1; return value + other; } f(1);',
      "src/a.ts": "export const value = 1; export const other = 1;",
    });
    expect(sure.imports).toEqual(["value", "other"]);
  });

  it("does not count recursion or a last write as use", async () => {
    const { sure } = await investigate({
      "src/index.ts":
        "function again() { again(); } let written = 1; written = 2; const loop = () => loop(); let read = 1; read = 2; console.log(read);",
    });
    expect(sure.functions).toEqual(["again"]);
    expect(sure.variables).toEqual(["written", "loop"]);
  });

  it("keeps an element that is only configured", async () => {
    const { sure } = await investigate({
      "src/index.ts":
        'const element = document.body; element.innerHTML = ""; const settings: any = {}; settings.on = true;',
    });
    expect(sure.variables).toEqual([]);
  });

  it("says when only the export keyword is unused", async () => {
    const { result } = await investigate({
      "src/index.ts": 'import { a } from "./a"; a;',
      "src/a.ts":
        "export const inner = 1; export const a = inner; export const gone = 1;",
    });
    expect(
      result.unusedExports.map(({ exportName, action }) => [
        exportName,
        action,
      ]),
    ).toEqual([
      ["inner", "unexport"],
      ["gone", "delete"],
    ]);
  });

  it("respects @public", async () => {
    const { sure } = await investigate({
      "src/index.ts": 'import { a } from "./a"; a;',
      "src/a.ts":
        "export const a = 1;\n/** @public */\nexport function api() { return inner(); }\nfunction inner() {}",
    });
    expect(sure.exports).toEqual([]);
    expect(sure.functions).toEqual([]);
  });
});

describe("evidence", () => {
  it("asks for a check instead of guessing", async () => {
    const { sure, reasons } = await investigate({
      "src/index.ts":
        'import { load } from "./loader"; load("x"); new Pool({ file: "src/pool/job.ts" });',
      "src/loader.ts":
        'const folder = "plugins"; export const load = (name: string) => import(name + folder);',
      "src/plugins/a.ts": "export default 1;",
      "src/pool/job.ts": "export const run = 1;",
      "src/deployed.ts": "export const main = 1;",
      "serverless.yml": "functions:\n  a:\n    handler: src/deployed.main",
      "src/tool.ts": "#!/usr/bin/env node\nconsole.log(1);",
      "scripts/once.ts": "export const x = 1;",
      "src/starts.ts": "console.log(1);",
      "src/really-dead.ts": "export const x = 1;",
    });
    expect(sure.files).toEqual(["src/really-dead.ts"]);
    expect(reasons.sort()).toEqual([
      "files in scripts are often run by hand or by a tool",
      "named in serverless.yml",
      "named in src/index.ts",
      "runs code and exports nothing, so it may be started directly",
      "src/loader.ts loads files by a name built at runtime",
      "starts with #!, so it may be run directly",
    ]);
  });

  it("finds packages named in strings, scripts, and pipelines", async () => {
    const { sure } = await investigate({
      "package.json": {
        dependencies: {
          "pino-pretty": "1",
          "ts-node": "1",
          serve: "1",
          x1: "1",
        },
      },
      "node_modules/x1/package.json": {},
      "src/index.ts": 'export const t = { target: "pino-pretty" };',
      "deploy.sh": "npx ts-node src/index.ts",
      Dockerfile: 'CMD ["serve", "dist"]',
    });
    expect(sure.packages).toEqual(["x1"]);
  });

  it("finds classes that a library adds", async () => {
    const { sure } = await investigate({
      "package.json": { dependencies: { nprogress: "1" } },
      "node_modules/nprogress/package.json": { main: "n.js" },
      "node_modules/nprogress/n.js": "x = '<div class=\"peg\"></div>'",
      "src/index.ts": 'import "nprogress"; import "./a.css";',
      "src/a.css": ".peg{} .dead{}",
    });
    expect(sure.classes).toEqual(["dead"]);
  });

  it("separates what only tests use", async () => {
    const { result, sure } = await investigate({
      "src/index.ts": 'import { a } from "./a"; a;',
      "src/a.ts": "export const a = 1; export const forTests = 1;",
      "src/a.test.ts": 'import { forTests } from "./a"; forTests;',
    });
    expect(sure.exports).toEqual([]);
    expect(result.unusedExports).toMatchObject([
      {
        exportName: "forTests",
        confidence: "review",
        reason: "only tests use it",
      },
    ]);
  });

  it("does not blame code behind a doubtful file", async () => {
    const { sure } = await investigate({
      "src/index.ts": "export {};",
      "scripts/seed.ts": 'import { rows } from "../src/rows"; rows;',
      "src/rows.ts": "export const rows = 1;",
    });
    expect(sure.files).toEqual([]);
  });
});

describe("project files", () => {
  it("skips what Git ignores but follows imports into it", async () => {
    const { sure } = await investigate({
      ".gitignore": "generated/\n*.local.ts",
      "src/index.ts": 'import { client } from "./generated/client"; client;',
      "src/generated/client.ts":
        'import { shared } from "../shared"; export const client = shared; export const extra = 1;',
      "src/shared.ts": "export const shared = 1;",
      "src/notes.local.ts": "export const x = 1;",
    });
    expect(sure.files).toEqual([]);
    expect(sure.exports).toEqual([]);
  });
});
