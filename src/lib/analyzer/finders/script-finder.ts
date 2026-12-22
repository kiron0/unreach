import * as path from "path";
import type { UnusedScript } from "../../../types/index.js";
import { escapeRegExp } from "../../../utils/glob.js";
import { readJson } from "../../../utils/json.js";
import type { DependencyGraph } from "../../graph.js";
import { mentions } from "../build-tools.js";

const CONVENTIONAL_SCRIPTS = new Set([
  "build",
  "bench",
  "clean",
  "dev",
  "deploy",
  "docs",
  "e2e",
  "format",
  "generate",
  "install",
  "lint",
  "pack",
  "prepare",
  "preview",
  "publish",
  "prepublish",
  "prepublishOnly",
  "release",
  "restart",
  "serve",
  "shrinkwrap",
  "start",
  "stop",
  "test",
  "typecheck",
  "uninstall",
  "version",
  "watch",
]);
const KNOWN_TOOLS =
  /\b(?:tsup|prettier|typescript|tsc|terser|esbuild|webpack|vite|rollup|jest|vitest|eslint|vitepress|tsx|biome|oxlint|playwright|cypress|storybook|turbo|nx)\b/;
const CALLER_PATTERNS = [
  ".github/**/*.{yml,yaml}",
  ".gitlab-ci.yml",
  ".circleci/config.yml",
  "azure-pipelines.yml",
  ".husky/*",
  "{Dockerfile,Makefile,Procfile,vercel.json,netlify.toml}",
  "*.md",
];

function isInvokedIn(text: string, scriptName: string): boolean {
  const escaped = escapeRegExp(scriptName);
  return new RegExp(
    `\\b(?:npm|yarn|pnpm|bun|run-s|run-p|npm-run-all|concurrently)\\b[^\\n&|;]*(?<![\\w:-])${escaped}(?![\\w:-])`,
  ).test(text);
}

export function findUnusedScripts(
  graph: DependencyGraph,
  usedPackages: Set<string>,
): UnusedScript[] {
  const packageJson = readJson(path.join(graph.files.root, "package.json"));
  const scripts: Record<string, string> = packageJson?.scripts ?? {};
  const names = Object.keys(scripts);
  if (names.length === 0) return [];

  const callers = graph.files
    .match(CALLER_PATTERNS)
    .map((file) => graph.readText(file))
    .join("\n");
  const runsUsedPackage = (command: string): boolean =>
    Array.from(usedPackages).some((name) => mentions(command, name));
  return names
    .filter((name) => {
      const hookTarget = name.match(/^(?:pre|post)(.+)$/)?.[1];
      if (
        CONVENTIONAL_SCRIPTS.has(name.split(":")[0]) ||
        (hookTarget !== undefined &&
          (hookTarget in scripts || CONVENTIONAL_SCRIPTS.has(hookTarget))) ||
        KNOWN_TOOLS.test(String(scripts[name])) ||
        runsUsedPackage(String(scripts[name]))
      ) {
        return false;
      }
      const otherCommands = names
        .filter((other) => other !== name)
        .map((other) => String(scripts[other]))
        .join("\n");
      return !isInvokedIn(`${otherCommands}\n${callers}`, name);
    })
    .map((scriptName) => ({
      scriptName,
      confidence: "review",
      reason: "you may run it by hand",
    }));
}
