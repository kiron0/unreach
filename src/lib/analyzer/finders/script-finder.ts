import fg from "fast-glob";
import * as fs from "fs";
import * as path from "path";
import type { UnusedScript } from "../../../types/index.js";
import { escapeRegExp } from "../../../utils/glob.js";
import { readJson } from "../../../utils/json.js";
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

function readCallers(cwd: string): string {
  return fg
    .sync(CALLER_PATTERNS, {
      cwd,
      absolute: true,
      dot: true,
      suppressErrors: true,
    })
    .map((file) => {
      try {
        return fs.readFileSync(file, "utf-8");
      } catch {
        return "";
      }
    })
    .join("\n");
}

function isInvokedIn(text: string, scriptName: string): boolean {
  const escaped = escapeRegExp(scriptName);
  return new RegExp(
    `\\b(?:npm|yarn|pnpm|bun|run-s|run-p|npm-run-all|concurrently)\\b[^\\n&|;]*(?<![\\w:-])${escaped}(?![\\w:-])`,
  ).test(text);
}

export function findUnusedScripts(
  cwd: string,
  usedPackages: Set<string>,
): UnusedScript[] {
  const packageJson = readJson(path.join(cwd, "package.json"));
  const scripts: Record<string, string> = packageJson?.scripts ?? {};
  const names = Object.keys(scripts);
  if (names.length === 0) return [];

  const callers = readCallers(cwd);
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
    .map((scriptName) => ({ scriptName }));
}
