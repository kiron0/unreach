import fg from "fast-glob";
import * as fs from "fs";
import * as path from "path";
import { readJson, readJsonWithComments } from "../utils/json.js";
import {
  ALWAYS_IGNORED,
  BUILD_DIRECTORIES,
  COMPONENT_EXTENSIONS,
  SCRIPT_EXTENSIONS,
} from "./file-kinds.js";
import { findWorkspaceDirectories } from "./resolver.js";

const SOURCE_DIRECTORIES = [
  "src",
  "source",
  "lib",
  "app",
  "packages",
  "modules",
];
const ENTRY_NAMES = [
  "index",
  "main",
  "app",
  "server",
  "client",
  "entry",
  "start",
];
const JS = "{ts,tsx,js,jsx,mts,cts,mjs,cjs}";
const NEXT_FILES =
  "{page,layout,route,template,default,loading,error,not-found,global-error,global-not-found,forbidden,unauthorized,sitemap,robots,manifest,icon,apple-icon,opengraph-image,twitter-image}";

const FRAMEWORKS: Array<{ packages: string[]; patterns: string[] }> = [
  {
    packages: ["next"],
    patterns: [
      `{,src/}pages/**/*.${JS}`,
      `{,src/}app/**/${NEXT_FILES}.${JS}`,
      `{,src/}{middleware,proxy,instrumentation,instrumentation-client}.${JS}`,
      `mdx-components.${JS}`,
    ],
  },
  {
    packages: ["nuxt"],
    patterns: [
      "{,app/}{app,error}.vue",
      `{,app/}{pages,components,layouts}/**/*.{vue,ts,tsx,js}`,
      `{,app/}{composables,utils,plugins,middleware}/**/*.${JS}`,
      `server/**/*.${JS}`,
    ],
  },
  {
    packages: ["@sveltejs/kit", "svelte"],
    patterns: [
      "src/routes/**/*.{svelte,ts,js}",
      `src/{hooks,hooks.client,hooks.server,service-worker,params/*}.${JS}`,
    ],
  },
  {
    packages: ["astro"],
    patterns: [
      "src/pages/**/*.{astro,md,mdx,ts,js}",
      `src/{middleware,content.config,content/config}.${JS}`,
    ],
  },
  {
    packages: ["gatsby"],
    patterns: [`src/{pages,templates,api}/**/*.${JS}`, `gatsby-*.${JS}`],
  },
  {
    packages: [
      "@remix-run/react",
      "@remix-run/dev",
      "@react-router/dev",
      "@tanstack/react-start",
    ],
    patterns: [
      `{app,src}/routes/**/*.${JS}`,
      `{app,src}/{root,routes,router,entry.client,entry.server}.${JS}`,
    ],
  },
  {
    packages: ["expo-router"],
    patterns: [`{,src/}app/**/*.${JS}`],
  },
  {
    packages: ["vitepress"],
    patterns: [`{,*/}.vitepress/{config,config/index,theme/index}.${JS}`],
  },
  {
    packages: ["vite"],
    patterns: [`src/main.${JS}`],
  },
  {
    packages: ["@angular/core"],
    patterns: ["src/{main,main.server,polyfills,test}.ts"],
  },
];

const REFERENCE_FILES = [
  "*.config.{js,ts,mjs,cjs,mts,cts}",
  "wrangler.{toml,json,jsonc}",
  "index.html",
  "src/index.html",
  "public/index.html",
];

export class EntryPointDetector {
  private readonly cwd: string;

  constructor(cwd: string = process.cwd()) {
    this.cwd = cwd;
  }

  async detectEntryPoints(
    customEntries?: string | string[],
  ): Promise<string[]> {
    const custom = [customEntries ?? []].flat();
    const entries = custom
      .map((entry) => this.resolveExisting(this.cwd, entry))
      .filter((entry): entry is string => entry !== null);
    if (entries.length > 0) return [...new Set(entries)];

    for (const directory of [this.cwd, ...findWorkspaceDirectories(this.cwd)]) {
      const packageJson = readJson(path.join(directory, "package.json"));
      entries.push(
        ...this.fromPackageJson(directory, packageJson),
        ...this.fromTsConfig(directory),
        ...this.fromCommonNames(directory),
        ...(await this.fromFrameworks(directory, packageJson)),
        ...(await this.fromReferences(directory)),
      );
    }
    return [...new Set(entries)];
  }

  private fromPackageJson(
    directory: string,
    packageJson: Record<string, any> | null,
  ): string[] {
    if (!packageJson) return [];
    const paths: string[] = [];
    const collect = (value: unknown): void => {
      if (typeof value === "string") paths.push(value);
      else if (value && typeof value === "object") {
        Object.values(value).forEach(collect);
      }
    };
    for (const field of [
      "bin",
      "main",
      "module",
      "browser",
      "exports",
      "types",
      "typings",
      "react-native",
    ]) {
      collect(packageJson[field]);
    }

    const entries = paths.flatMap((entry) =>
      this.toSourceFiles(directory, entry),
    );
    for (const command of Object.values(packageJson.scripts ?? {})) {
      for (const token of String(command).split(/[\s"'=;&|()]+/)) {
        const file = this.resolveScriptToken(directory, token);
        if (file) entries.push(file);
      }
    }
    return entries;
  }

  private resolveScriptToken(directory: string, token: string): string | null {
    if (
      !token.includes("/") &&
      !SCRIPT_EXTENSIONS.includes(path.extname(token))
    ) {
      return null;
    }
    const resolved = this.resolveExisting(directory, token);
    return resolved && this.isSource(resolved) && !this.isInBuild(resolved)
      ? resolved
      : null;
  }

  private toSourceFiles(directory: string, entry: string): string[] {
    if (entry.includes("*")) {
      const pattern = entry.replace(/^\.\//, "").replace(/\*+/g, "**/*");
      if (BUILD_DIRECTORIES.includes(pattern.split("/")[0])) return [];
      return fg
        .sync(pattern, {
          cwd: directory,
          absolute: true,
          ignore: ALWAYS_IGNORED,
        })
        .map((file) => path.normalize(file))
        .filter((file) => this.isSource(file));
    }

    const direct = this.resolveExisting(directory, entry);
    if (direct && !this.isInBuild(direct)) {
      return this.isSource(direct) ? [direct] : [];
    }
    const source = this.findSource(directory, entry);
    return source ? [source] : [];
  }

  private findSource(directory: string, entry: string): string | null {
    const segments = path.normalize(entry).split(path.sep).filter(Boolean);
    for (let skip = 1; skip < segments.length; skip++) {
      const remainder = segments.slice(skip).join("/");
      const stem = remainder.replace(/(?:\.d)?\.[cm]?[jt]sx?$/, "");
      for (const root of [...SOURCE_DIRECTORIES, "."]) {
        for (const candidate of [stem, `${stem}/index`]) {
          for (const extension of SCRIPT_EXTENSIONS) {
            const file = path.join(directory, root, candidate + extension);
            if (this.isFile(file)) return file;
          }
        }
      }
    }
    return null;
  }

  private fromTsConfig(directory: string): string[] {
    const tsConfig = readJsonWithComments(
      path.join(directory, "tsconfig.json"),
    );
    const listed = [tsConfig?.files ?? [], tsConfig?.include ?? []].flat();
    return listed
      .filter((entry) => typeof entry === "string" && !entry.includes("*"))
      .map((entry) => this.resolveExisting(directory, entry))
      .filter(
        (entry): entry is string => entry !== null && this.isSource(entry),
      );
  }

  private fromCommonNames(directory: string): string[] {
    for (const sourceDirectory of [...SOURCE_DIRECTORIES, "."]) {
      for (const name of ENTRY_NAMES) {
        for (const extension of SCRIPT_EXTENSIONS) {
          for (const candidate of [
            path.join(directory, sourceDirectory, `${name}${extension}`),
            path.join(directory, sourceDirectory, name, `index${extension}`),
          ]) {
            if (this.isFile(candidate)) return [candidate];
          }
        }
      }
    }
    return [];
  }

  private async fromFrameworks(
    directory: string,
    packageJson: Record<string, any> | null,
  ): Promise<string[]> {
    const installed = {
      ...packageJson?.dependencies,
      ...packageJson?.devDependencies,
      ...packageJson?.peerDependencies,
    };
    const patterns = FRAMEWORKS.filter(
      ({ packages }) =>
        packageJson === null || packages.some((name) => name in installed),
    ).flatMap((framework) => framework.patterns);
    if (patterns.length === 0) return [];

    const files = await fg(patterns, {
      cwd: directory,
      absolute: true,
      dot: true,
      ignore: this.ignorePatterns(),
      suppressErrors: true,
    });
    return files.map((file) => path.normalize(file)).sort();
  }

  private async fromReferences(directory: string): Promise<string[]> {
    const files = await fg(REFERENCE_FILES, {
      cwd: directory,
      absolute: true,
      ignore: this.ignorePatterns(),
      suppressErrors: true,
    });
    const entries: string[] = [];
    for (const file of files) {
      const content = fs.readFileSync(file, "utf-8");
      for (const match of content.matchAll(
        /["'`]([^"'`\s]+\.[cm]?[jt]sx?)["'`]/g,
      )) {
        const reference = match[1].replace(/^\/+/, "");
        const resolved = [directory, path.dirname(file)]
          .map((base) => this.resolveExisting(base, reference))
          .find((candidate) => candidate !== null);
        if (resolved && this.isSource(resolved) && !this.isInBuild(resolved)) {
          entries.push(resolved);
        }
      }
    }
    return entries;
  }

  private ignorePatterns(): string[] {
    return [
      ...ALWAYS_IGNORED,
      ...BUILD_DIRECTORIES.map((directory) => `${directory}/**`),
    ];
  }

  private resolveExisting(base: string, relativePath: string): string | null {
    const resolved = path.resolve(base, relativePath);
    return this.isFile(resolved) ? resolved : null;
  }

  private isFile(filePath: string): boolean {
    try {
      return fs.statSync(filePath).isFile();
    } catch {
      return false;
    }
  }

  private isSource(filePath: string): boolean {
    const extension = path.extname(filePath);
    return (
      SCRIPT_EXTENSIONS.includes(extension) ||
      COMPONENT_EXTENSIONS.includes(extension)
    );
  }

  private isInBuild(filePath: string): boolean {
    return path
      .relative(this.cwd, filePath)
      .split(path.sep)
      .some((segment) => BUILD_DIRECTORIES.includes(segment));
  }
}
