import * as fs from "fs";
import * as path from "path";
import { readJson, readJsonWithComments } from "../utils/json.js";
import { COMPONENT_EXTENSIONS, SCRIPT_EXTENSIONS } from "./file-kinds.js";
import { ProjectFiles } from "./project-files.js";

const SOURCE_DIRECTORIES = [
  "src",
  "source",
  "lib",
  "app",
  "packages",
  "modules",
];
const ENTRY_FIELDS = [
  "bin",
  "main",
  "module",
  "browser",
  "exports",
  "types",
  "typings",
  "react-native",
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
  "{,src/,public/}index.html",
];

function isSource(filePath: string): boolean {
  const extension = path.extname(filePath);
  return (
    SCRIPT_EXTENSIONS.includes(extension) ||
    COMPONENT_EXTENSIONS.includes(extension)
  );
}

export class EntryPointDetector {
  private files!: ProjectFiles;
  private known = new Set<string>();

  constructor(
    private readonly cwd: string = process.cwd(),
    private readonly suppliedFiles?: ProjectFiles,
  ) {}

  async detectEntryPoints(
    customEntries?: string | string[],
  ): Promise<string[]> {
    const custom = [customEntries ?? []]
      .flat()
      .map((entry) => path.resolve(this.cwd, entry))
      .filter((entry) => {
        try {
          return fs.statSync(entry).isFile();
        } catch {
          return false;
        }
      });
    if (custom.length > 0) return [...new Set(custom)];

    this.files = this.suppliedFiles ?? new ProjectFiles(this.cwd);
    this.known = new Set(this.files.all);
    const entries = ["", ...this.files.workspaces].flatMap((directory) => {
      const packageJson = readJson(
        path.join(this.cwd, directory, "package.json"),
      );
      return [
        ...this.fromPackageJson(directory, packageJson),
        ...this.fromTsConfig(directory),
        ...this.fromCommonNames(directory),
        ...this.fromFrameworks(directory, packageJson),
        ...this.fromReferences(directory),
      ];
    });
    return [...new Set(entries)].map((entry) => this.files.absolute(entry));
  }

  private find(directory: string, relativePath: string): string | null {
    const joined = path.posix.join(
      directory,
      relativePath.replace(/\\/g, "/").replace(/^\/+/, ""),
    );
    return this.known.has(joined) ? joined : null;
  }

  private findSourceFile(directory: string, file: string): string | null {
    const found = this.find(directory, file);
    return found && isSource(found) ? found : null;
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
    for (const field of ENTRY_FIELDS) collect(packageJson[field]);

    const entries = paths.flatMap((entry) =>
      this.toSourceFiles(directory, entry),
    );
    for (const command of Object.values(packageJson.scripts ?? {})) {
      for (const token of String(command).split(/[\s"'=;&|()]+/)) {
        const file = this.findSourceFile(directory, token);
        if (file) entries.push(file);
      }
    }
    return entries;
  }

  private toSourceFiles(directory: string, entry: string): string[] {
    if (entry.includes("*")) {
      const pattern = entry.replace(/^\.\//, "").replace(/\*+/g, "**");
      return this.files
        .match([pattern], directory)
        .filter((file) => isSource(file));
    }
    const direct = this.findSourceFile(directory, entry);
    if (direct) return [direct];
    const source = this.findSource(directory, entry);
    return source ? [source] : [];
  }

  private findSource(directory: string, entry: string): string | null {
    const segments = path.posix.normalize(entry).split("/").filter(Boolean);
    for (let skip = 1; skip < segments.length; skip++) {
      const remainder = segments.slice(skip).join("/");
      const stem = remainder.replace(/(?:\.d)?\.[cm]?[jt]sx?$/, "");
      for (const root of [...SOURCE_DIRECTORIES, "."]) {
        for (const candidate of [stem, `${stem}/index`]) {
          for (const extension of SCRIPT_EXTENSIONS) {
            const found = this.find(
              directory,
              `${root}/${candidate}${extension}`,
            );
            if (found) return found;
          }
        }
      }
    }
    return null;
  }

  private fromTsConfig(directory: string): string[] {
    const tsConfig = readJsonWithComments(
      path.join(this.cwd, directory, "tsconfig.json"),
    );
    return [tsConfig?.files ?? [], tsConfig?.include ?? []]
      .flat()
      .filter((entry) => typeof entry === "string" && !entry.includes("*"))
      .map((entry) => this.findSourceFile(directory, entry))
      .filter((entry): entry is string => entry !== null);
  }

  private fromCommonNames(directory: string): string[] {
    for (const sourceDirectory of [...SOURCE_DIRECTORIES, "."]) {
      for (const name of ENTRY_NAMES) {
        for (const extension of SCRIPT_EXTENSIONS) {
          for (const candidate of [
            `${sourceDirectory}/${name}${extension}`,
            `${sourceDirectory}/${name}/index${extension}`,
          ]) {
            const found = this.find(directory, candidate);
            if (found) return [found];
          }
        }
      }
    }
    return [];
  }

  private fromFrameworks(
    directory: string,
    packageJson: Record<string, any> | null,
  ): string[] {
    const installed = {
      ...packageJson?.dependencies,
      ...packageJson?.devDependencies,
      ...packageJson?.peerDependencies,
    };
    const patterns = FRAMEWORKS.filter(
      ({ packages }) =>
        packageJson === null || packages.some((name) => name in installed),
    ).flatMap((framework) => framework.patterns);
    return patterns.length > 0 ? this.files.match(patterns, directory) : [];
  }

  private fromReferences(directory: string): string[] {
    return this.files.match(REFERENCE_FILES, directory).flatMap((file) => {
      const content = fs.readFileSync(this.files.absolute(file), "utf-8");
      return Array.from(
        content.matchAll(/["'`]([^"'`\s]+\.[cm]?[jt]sx?)["'`]/g),
        ([, reference]) =>
          this.findSourceFile(directory, reference) ??
          this.findSourceFile(path.posix.dirname(file), reference),
      ).filter((entry): entry is string => entry !== null);
    });
  }
}
