import * as fs from "fs";
import ignore, { type Ignore } from "ignore";
import * as path from "path";
import { matchesPath } from "../utils/glob.js";
import { readJson } from "../utils/json.js";
import { BUILD_DIRECTORIES } from "./file-kinds.js";

const NEVER_ENTERED = new Set(["node_modules", ".git", ".svn", ".hg"]);
const KNOWN_DOT_DIRECTORIES = new Set([
  ".vitepress",
  ".storybook",
  ".github",
  ".husky",
  ".circleci",
]);
const NESTED_OUTPUT = new Set([
  "dist",
  ".next",
  ".nuxt",
  ".output",
  ".svelte-kit",
  "coverage",
]);

interface IgnoreRule {
  matcher: Ignore;
  toRulePath: (file: string) => string;
}

function readIgnoreFile(directory: string): Ignore | null {
  try {
    const content = fs.readFileSync(
      path.join(directory, ".gitignore"),
      "utf-8",
    );
    return ignore().add(content);
  } catch {
    return null;
  }
}

function isIgnored(file: string, rules: IgnoreRule[]): boolean {
  let result = false;
  for (const { matcher, toRulePath } of rules) {
    const verdict = matcher.test(toRulePath(file));
    if (verdict.ignored) result = true;
    else if (verdict.unignored) result = false;
  }
  return result;
}

export class ProjectFiles {
  readonly all: string[] = [];
  readonly workspaces: string[] = [];

  constructor(readonly root: string) {
    this.walk("", this.parentRules());
    this.all.sort();
    this.workspaces = this.findWorkspaces();
    if (this.workspaces.length > 0) {
      const outputs = this.workspaces.flatMap((workspace) =>
        BUILD_DIRECTORIES.map((directory) => `${workspace}/${directory}/`),
      );
      const kept = this.all.filter(
        (file) => !outputs.some((output) => file.startsWith(output)),
      );
      this.all.splice(0, this.all.length, ...kept);
    }
  }

  private parentRules(): IgnoreRule[] {
    const rules: IgnoreRule[] = [];
    let directory = this.root;
    while (!fs.existsSync(path.join(directory, ".git"))) {
      const parent = path.dirname(directory);
      if (parent === directory) return [];
      directory = parent;
      const base = path.relative(directory, this.root).replace(/\\/g, "/");
      const matcher = readIgnoreFile(directory);
      if (matcher && !matcher.ignores(`${base}/`)) {
        rules.unshift({ matcher, toRulePath: (file) => `${base}/${file}` });
      }
    }
    return rules;
  }

  private walk(relative: string, rules: IgnoreRule[]): void {
    const directory = path.join(this.root, relative);
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(directory, { withFileTypes: true });
    } catch {
      return;
    }
    const matcher = entries.some((entry) => entry.name === ".gitignore")
      ? readIgnoreFile(directory)
      : null;
    const offset = relative ? relative.length + 1 : 0;
    const active = matcher
      ? [
          ...rules,
          { matcher, toRulePath: (file: string) => file.slice(offset) },
        ]
      : rules;

    for (const entry of entries) {
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (this.isSkippedDirectory(entry.name, relative === "")) continue;
        if (isIgnored(`${child}/`, active)) continue;
        this.walk(child, active);
      } else if (entry.isFile() && !isIgnored(child, active)) {
        this.all.push(child);
      }
    }
  }

  private isSkippedDirectory(name: string, isTopLevel: boolean): boolean {
    if (NEVER_ENTERED.has(name) || NESTED_OUTPUT.has(name)) return true;
    if (name.startsWith(".")) return !KNOWN_DOT_DIRECTORIES.has(name);
    return isTopLevel && BUILD_DIRECTORIES.includes(name);
  }

  private findWorkspaces(): string[] {
    const packageJson = readJson(path.join(this.root, "package.json"));
    const declared = Array.isArray(packageJson?.workspaces)
      ? packageJson.workspaces
      : packageJson?.workspaces?.packages;
    const patterns: string[] = Array.isArray(declared)
      ? declared.filter((pattern) => typeof pattern === "string")
      : [];
    try {
      const content = fs.readFileSync(
        path.join(this.root, "pnpm-workspace.yaml"),
        "utf-8",
      );
      const block = content.match(
        /^packages:\s*\n((?:\s+-.*\n?|\s*#.*\n)*)/m,
      )?.[1];
      for (const match of (block ?? "").matchAll(
        /^\s+-\s*["']?([^"'#\n]+?)["']?\s*(?:#.*)?$/gm,
      )) {
        patterns.push(match[1]);
      }
    } catch {}
    if (patterns.length === 0) return [];

    const clean = patterns.map((pattern) => pattern.replace(/\/+$/, ""));
    const included = clean.filter((pattern) => !pattern.startsWith("!"));
    const excluded = clean
      .filter((pattern) => pattern.startsWith("!"))
      .map((pattern) => pattern.slice(1));
    const isMatch = (directory: string, list: string[]) =>
      list.some((pattern) => matchesPath(directory, pattern));

    return this.all
      .filter((file) => file.endsWith("/package.json"))
      .map((file) => file.slice(0, -"/package.json".length))
      .filter(
        (directory) =>
          isMatch(directory, included) && !isMatch(directory, excluded),
      );
  }

  absolute(file: string): string {
    return path.join(this.root, file);
  }

  relative(file: string): string {
    return path.relative(this.root, file).split(path.sep).join("/");
  }

  match(patterns: string[], base = ""): string[] {
    const prefix = base ? `${base}/` : "";
    return this.all.filter(
      (file) =>
        file.startsWith(prefix) &&
        patterns.some((pattern) =>
          matchesPath(file.slice(prefix.length), pattern),
        ),
    );
  }

  withExtensions(extensions: string[]): string[] {
    const wanted = new Set(extensions);
    return this.all.filter((file) =>
      wanted.has(path.posix.extname(file).toLowerCase()),
    );
  }
}
