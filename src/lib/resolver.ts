import fg from "fast-glob";
import * as fs from "fs";
import * as path from "path";
import ts from "typescript";
import { readJson } from "../utils/json.js";
import {
  ALWAYS_IGNORED,
  COMPONENT_EXTENSIONS,
  SCRIPT_EXTENSIONS,
} from "./file-kinds.js";

interface PathAlias {
  prefix: string;
  suffix: string;
  isExact: boolean;
  targets: string[];
}

const SOURCE_EXTENSIONS_FOR: Record<string, string[]> = {
  ".js": [".ts", ".tsx", ".jsx"],
  ".jsx": [".tsx"],
  ".mjs": [".mts"],
  ".cjs": [".cts"],
};
const RESOLVED_EXTENSIONS = [...SCRIPT_EXTENSIONS, ...COMPONENT_EXTENSIONS];

export function findWorkspaceDirectories(cwd: string): string[] {
  const packageJson = readJson(path.join(cwd, "package.json"));
  const declared = Array.isArray(packageJson?.workspaces)
    ? packageJson.workspaces
    : packageJson?.workspaces?.packages;
  const patterns: string[] = Array.isArray(declared)
    ? declared.filter((pattern) => typeof pattern === "string")
    : [];

  try {
    const content = fs.readFileSync(
      path.join(cwd, "pnpm-workspace.yaml"),
      "utf-8",
    );
    const block = content.match(/^packages:\s*\n((?:\s+-.*\n?|\s*#.*\n)*)/m);
    for (const match of (block?.[1] ?? "").matchAll(
      /^\s+-\s*["']?([^"'#\n]+?)["']?\s*(?:#.*)?$/gm,
    )) {
      patterns.push(match[1]);
    }
  } catch {}

  if (patterns.length === 0) return [];
  return fg
    .sync(
      patterns.map((pattern) =>
        pattern.startsWith("!")
          ? pattern
          : `${pattern.replace(/\/+$/, "")}/package.json`,
      ),
      { cwd, absolute: true, ignore: ALWAYS_IGNORED },
    )
    .map((file) => path.dirname(path.normalize(file)));
}

export class ModuleResolver {
  private readonly cache = new Map<string, string | null>();
  private readonly aliasesByDirectory = new Map<string, PathAlias[]>();
  private readonly workspaces = new Map<string, string>();
  private readonly importsMap: Record<string, unknown>;

  constructor(
    private readonly cwd: string,
    private readonly hasNode: (filePath: string) => boolean,
  ) {
    for (const directory of findWorkspaceDirectories(cwd)) {
      const name = readJson(path.join(directory, "package.json"))?.name;
      if (typeof name === "string") this.workspaces.set(name, directory);
    }
    const packageJson = readJson(path.join(cwd, "package.json"));
    if (typeof packageJson?.name === "string") {
      this.workspaces.set(packageJson.name, cwd);
    }
    this.importsMap = packageJson?.imports ?? {};
  }

  clear(): void {
    this.cache.clear();
  }

  resolve(importPath: string, fromFile: string): string | null {
    const cacheKey = `${path.dirname(fromFile)}\0${importPath}`;
    const known = this.cache.get(cacheKey);
    if (known !== undefined) return known;

    let result: string | null = null;
    for (const base of this.candidates(importPath, fromFile)) {
      result = this.probe(base, this.hasNode);
      if (result) break;
    }
    this.cache.set(cacheKey, result);
    return result;
  }

  resolveOnDisk(importPath: string, fromFile: string): string | null {
    for (const base of this.candidates(importPath, fromFile)) {
      const found = this.probe(base, (file) => {
        try {
          return fs.statSync(file).isFile();
        } catch {
          return false;
        }
      });
      if (found) return found;
    }
    return null;
  }

  isLocal(importPath: string, fromFile: string): boolean {
    return (
      /^\.{1,2}(?:\/|$)/.test(importPath) ||
      importPath.startsWith("/") ||
      this.matchAliases(importPath, fromFile, false).length > 0
    );
  }

  private candidates(importPath: string, fromFile: string): string[] {
    const cleaned = importPath
      .replace(/^[\w-]+!/, "")
      .replace(/[?].*$/, "")
      .replace(/(?!^)#.*$/, "");
    if (!cleaned) return [];

    if (/^\.{1,2}(?:\/|$)/.test(cleaned)) {
      return [path.resolve(path.dirname(fromFile), cleaned)];
    }
    if (path.isAbsolute(cleaned)) {
      return [
        path.normalize(cleaned),
        path.join(this.cwd, cleaned),
        path.join(this.cwd, "public", cleaned),
      ];
    }
    if (cleaned.startsWith("#")) {
      const mapped = this.matchImportsMap(cleaned);
      if (mapped.length > 0) return mapped;
    }
    return [
      ...this.matchAliases(cleaned, fromFile, true),
      ...this.matchWorkspace(cleaned),
    ];
  }

  private probe(
    base: string,
    exists: (filePath: string) => boolean,
  ): string | null {
    if (exists(base)) return base;

    const extension = path.extname(base);
    const stem = base.slice(0, base.length - extension.length);
    for (const replacement of SOURCE_EXTENSIONS_FOR[extension] ?? []) {
      if (exists(stem + replacement)) return stem + replacement;
    }
    for (const candidate of RESOLVED_EXTENSIONS) {
      if (exists(base + candidate)) return base + candidate;
    }
    for (const candidate of RESOLVED_EXTENSIONS) {
      const indexFile = path.join(base, `index${candidate}`);
      if (exists(indexFile)) return indexFile;
    }
    return exists(`${base}.d.ts`) ? `${base}.d.ts` : null;
  }

  private matchImportsMap(importPath: string): string[] {
    const results: string[] = [];
    const collect = (target: unknown, wildcard: string): void => {
      if (typeof target === "string") {
        if (target.startsWith(".")) {
          results.push(path.join(this.cwd, target.replace(/\*/g, wildcard)));
        }
      } else if (target && typeof target === "object") {
        for (const value of Object.values(target)) collect(value, wildcard);
      }
    };
    for (const [key, target] of Object.entries(this.importsMap)) {
      const [prefix, suffix] = key.split("*");
      if (suffix === undefined) {
        if (key === importPath) collect(target, "");
      } else if (
        importPath.startsWith(prefix) &&
        importPath.endsWith(suffix) &&
        importPath.length >= prefix.length + suffix.length
      ) {
        collect(
          target,
          importPath.slice(prefix.length, importPath.length - suffix.length),
        );
      }
    }
    return results;
  }

  private matchWorkspace(importPath: string): string[] {
    const segments = importPath.split("/");
    const nameLength = importPath.startsWith("@") ? 2 : 1;
    const directory = this.workspaces.get(
      segments.slice(0, nameLength).join("/"),
    );
    if (!directory) return [];
    const subpath = segments.slice(nameLength).join("/");
    return [
      path.join(directory, "src", subpath),
      path.join(directory, subpath),
    ];
  }

  private matchAliases(
    importPath: string,
    fromFile: string,
    includeBaseUrl: boolean,
  ): string[] {
    const matches: Array<{ length: number; targets: string[] }> = [];
    for (const alias of this.aliasesFor(path.dirname(fromFile))) {
      const isBaseUrl = alias.prefix === "" && alias.suffix === "";
      if (isBaseUrl && !alias.isExact && !includeBaseUrl) continue;
      if (alias.isExact) {
        if (importPath === alias.prefix) {
          matches.push({ length: Infinity, targets: alias.targets });
        }
      } else if (
        importPath.startsWith(alias.prefix) &&
        importPath.endsWith(alias.suffix) &&
        importPath.length >= alias.prefix.length + alias.suffix.length
      ) {
        const wildcard = importPath.slice(
          alias.prefix.length,
          importPath.length - alias.suffix.length,
        );
        matches.push({
          length: alias.prefix.length,
          targets: alias.targets.map((target) =>
            target.replace("*", () => wildcard),
          ),
        });
      }
    }
    return matches
      .sort((a, b) => b.length - a.length)
      .flatMap((match) => match.targets);
  }

  private aliasesFor(directory: string): PathAlias[] {
    const known = this.aliasesByDirectory.get(directory);
    if (known) return known;

    const isInsideProject = !path
      .relative(this.cwd, directory)
      .startsWith("..");
    const configPath = ["tsconfig.json", "jsconfig.json"]
      .map((name) => path.join(directory, name))
      .find((candidate) => fs.existsSync(candidate));

    let aliases: PathAlias[] = [];
    if (configPath) aliases = this.readAliases(configPath);
    if (
      aliases.length === 0 &&
      isInsideProject &&
      path.normalize(directory) !== path.normalize(this.cwd)
    ) {
      aliases = this.aliasesFor(path.dirname(directory));
    }
    this.aliasesByDirectory.set(directory, aliases);
    return aliases;
  }

  private readAliases(configPath: string, isReference = false): PathAlias[] {
    const { config } = ts.readConfigFile(configPath, ts.sys.readFile);
    if (!config) return [];
    const directory = path.dirname(configPath);
    const { options } = ts.parseJsonConfigFileContent(
      config,
      { ...ts.sys, readDirectory: () => [] },
      directory,
    );
    const pathsBase =
      options.baseUrl ?? (options.pathsBasePath as string) ?? directory;

    const aliases: PathAlias[] = Object.entries(options.paths ?? {}).map(
      ([pattern, targets]) => {
        const [prefix, suffix] = pattern.split("*");
        return {
          prefix,
          suffix: suffix ?? "",
          isExact: suffix === undefined,
          targets: targets.map((target) => path.resolve(pathsBase, target)),
        };
      },
    );
    if (options.baseUrl) {
      aliases.push({
        prefix: "",
        suffix: "",
        isExact: false,
        targets: [path.join(options.baseUrl, "*")],
      });
    }
    if (aliases.length === 0 && !isReference) {
      for (const reference of config.references ?? []) {
        if (typeof reference?.path !== "string") continue;
        const target = path.resolve(directory, reference.path);
        const file = target.endsWith(".json")
          ? target
          : path.join(target, "tsconfig.json");
        if (path.dirname(file) === directory && fs.existsSync(file)) {
          aliases.push(...this.readAliases(file, true));
        }
      }
    }
    return aliases;
  }
}
