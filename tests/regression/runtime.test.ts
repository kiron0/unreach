import * as fs from "fs";
import * as path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runScan } from "../../src/cli/handler.js";
import { ResultFormatter } from "../../src/lib/formatter.js";
import { DependencyGraph } from "../../src/lib/graph.js";
import type { ScanResult } from "../../src/types/index.js";
import { OutputFormat } from "../../src/utils/export.js";
import { escapeCsv, serializeForScript } from "../../src/utils/sanitize.js";
import { compareVersions } from "../../src/utils/version-check.js";
import { generateDependencyGraph } from "../../src/utils/visualization.js";
import { createProject, scan, type ProjectFiles } from "./project.js";

const created: string[] = [];

function project(files: ProjectFiles): string {
  const directory = createProject(files);
  created.push(directory);
  return directory;
}

function resultWith(overrides: Partial<ScanResult>): ScanResult {
  return {
    unusedPackages: [],
    unusedImports: [],
    unusedExports: [],
    unusedFunctions: [],
    unusedVariables: [],
    unusedFiles: [],
    unusedConfigs: [],
    unusedScripts: [],
    unusedTypes: [],
    unusedCSSClasses: [],
    unusedAssets: [],
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const directory of created.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

const SOURCES = {
  "src/index.ts": 'import { a } from "./a"; import { b } from "./a"; a();',
  "src/a.ts":
    "export function a() {} export const b = 1; export const dead = 2; type T = 1;",
  "src/orphan.ts": "export {};",
};

describe("incremental scans", () => {
  it("returns the same findings from the cache", async () => {
    const directory = project(SOURCES);
    const cold = await scan(directory, {}, true);
    const warm = await scan(directory, {}, true);
    expect(warm).toEqual(cold);
    expect(cold.unusedExports.map((item) => item.exportName)).toEqual(["dead"]);
  });

  it("re-reads files when their cached result is gone", async () => {
    const directory = project(SOURCES);
    const cold = await scan(directory, {}, true);
    fs.rmSync(path.join(directory, ".unreach", "asts"), { recursive: true });
    expect(await scan(directory, {}, true)).toEqual(cold);
  });

  it("notices edits and deletions", async () => {
    const directory = project(SOURCES);
    await scan(directory, {}, true);
    fs.writeFileSync(path.join(directory, "src/a.ts"), "export const a = 1;");
    fs.rmSync(path.join(directory, "src/orphan.ts"));
    const result = await scan(directory, {}, true);
    expect(result.unusedExports).toEqual([]);
    expect(result.unusedFiles).toEqual([]);
    expect(
      fs.readdirSync(path.join(directory, ".unreach", "asts")),
    ).toHaveLength(2);
  });

  it("ignores its own cache without editing the project's .gitignore", async () => {
    const directory = project({ ...SOURCES, ".gitignore": "dist\n" });
    fs.mkdirSync(path.join(directory, ".git"));
    await scan(directory, {}, true);
    expect(fs.readFileSync(path.join(directory, ".gitignore"), "utf-8")).toBe(
      "dist\n",
    );
    expect(
      fs.readFileSync(path.join(directory, ".unreach/.gitignore"), "utf-8"),
    ).toBe("*\n");
  });

  it("writes nothing when incremental analysis is off", async () => {
    const directory = project(SOURCES);
    await scan(directory, {}, false);
    expect(fs.existsSync(path.join(directory, ".unreach"))).toBe(false);
  });
});

describe("runScan", () => {
  it("prints nothing to stdout in quiet mode", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await runScan({ cwd: project(SOURCES), quiet: true });
    expect(log).not.toHaveBeenCalled();
  });

  it("scans the surrounding project when given a file", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const directory = project({ ...SOURCES, "package.json": {} });
    const result = await runScan({
      cwd: path.join(directory, "src/index.ts"),
      quiet: true,
      export: OutputFormat.Json,
    });
    expect(result).toBeUndefined();
    expect(fs.existsSync(path.join(directory, "reports"))).toBe(true);
  });

  it("passes the configured watch rate limit back to the watcher", async () => {
    const directory = project({
      ...SOURCES,
      "unreach.config.js": "module.exports = { watchRateLimit: 4 };",
    });
    const options = { cwd: directory, quiet: true, watchRateLimit: undefined };
    await runScan(options);
    expect(options.watchRateLimit).toBe(4);
  });

  it("keeps absolute paths out of exported reports", async () => {
    const directory = project({ ...SOURCES, "src/orphan.png": "x" });
    await runScan({
      cwd: directory,
      quiet: true,
      export: [
        OutputFormat.Json,
        OutputFormat.Csv,
        OutputFormat.Tsv,
        OutputFormat.Md,
        OutputFormat.Html,
      ],
    });
    const reports = path.join(directory, "reports");
    for (const name of fs.readdirSync(reports)) {
      const content = fs.readFileSync(path.join(reports, name), "utf-8");
      expect(content).toContain("orphan");
      expect(content).not.toContain(directory);
    }
  });
});

describe("report safety", () => {
  const formatter = new ResultFormatter();
  const payload = '<img src=x onerror="alert(1)">';

  it("escapes HTML", () => {
    const html = formatter.formatForExport(
      resultWith({
        unusedFiles: [{ file: payload }],
        unusedScripts: [{ scriptName: payload }],
      }),
      OutputFormat.Html,
    );
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });

  it("escapes Markdown tables", () => {
    const markdown = formatter.formatForExport(
      resultWith({ unusedExports: [{ file: "a|b.ts", exportName: "x" }] }),
      OutputFormat.Md,
    );
    expect(markdown).toContain("a\\|b.ts");
  });

  it("quotes CSV and neutralises formulas but keeps scoped packages", () => {
    expect(escapeCsv('a"b,c')).toBe('"a""b,c"');
    expect(escapeCsv("=cmd|' /C calc'!A0")).toMatch(/^"'=/);
    expect(escapeCsv("@SUM(1)")).toBe('"\'@SUM(1)"');
    expect(escapeCsv("@acme/ui")).toBe('"@acme/ui"');
  });

  it("keeps package versions out of CSV names", () => {
    const csv = formatter.formatForExport(
      resultWith({ unusedPackages: [{ name: "@acme/ui", version: "^1.0.0" }] }),
      OutputFormat.Csv,
    );
    expect(csv.split("\n")[1]).toBe('Package,,"@acme/ui",,');
  });

  it("strips terminal control characters", () => {
    const text = formatter.format(
      resultWith({ unusedScripts: [{ scriptName: "a\u001b[2Jb" }] }),
    );
    expect(text).toContain("a[2Jb");
  });

  it("cannot break out of the graph script element", async () => {
    expect(serializeForScript("</script><b>")).not.toContain("</script>");
    const directory = project({
      "src/index.ts": 'import "./x</script><script>alert(1)</script>";',
    });
    const graph = new DependencyGraph(directory);
    await graph.build([path.join(directory, "src/index.ts")], false, false);
    const output = path.join(directory, "graph.html");
    generateDependencyGraph(graph, output, directory);
    const html = fs.readFileSync(output, "utf-8");
    expect(html).not.toContain("<script>alert");
    expect(html).toMatch(/integrity="sha384-/);
    expect(html).toMatch(/vis-network@\d+\.\d+\.\d+\//);
  });
});

describe("compareVersions", () => {
  it("orders releases and prereleases", () => {
    expect(compareVersions("1.9.0", "1.10.0")).toBe(-1);
    expect(compareVersions("1.0.0-beta.2", "1.0.0")).toBe(-1);
    expect(compareVersions("1.0.0-beta.10", "1.0.0-beta.2")).toBe(1);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
  });
});
