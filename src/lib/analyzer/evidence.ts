import * as path from "path";
import type { DependencyGraph } from "../graph.js";
import type { Liveness } from "./liveness.js";

const REFERENCE_NAMES =
  /(?:^|\/)(?:Dockerfile[\w.-]*|Makefile|Procfile|Jenkinsfile|Justfile|Taskfile\.ya?ml)$/;
const REFERENCE_EXTENSIONS = new Set([
  ".yml",
  ".yaml",
  ".toml",
  ".json",
  ".jsonc",
  ".json5",
  ".sh",
  ".bash",
  ".html",
  ".htm",
  ".xml",
  ".plist",
  ".tf",
  ".conf",
  ".webmanifest",
]);
const LOCK_OR_OUTPUT =
  /(?:^|\/)(?:unreach-dg\.html|unreach-report[\w-]*\.\w+|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lock|composer\.lock)$/;
const SOURCE_SUFFIX = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|mdx?)$/;
const STANDALONE_FOLDER =
  /(?:^|\/)(scripts?|bin|tools|migrations?|seeds?|seeders|examples?|fixtures|templates|benchmarks?)\//;
const FRAMEWORK_EXPORTS = new Set([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
  "generateMetadata",
  "generateStaticParams",
  "generateViewport",
  "metadata",
  "viewport",
  "getServerSideProps",
  "getStaticProps",
  "getStaticPaths",
  "loader",
  "action",
  "clientLoader",
  "clientAction",
  "ErrorBoundary",
  "HydrateFallback",
  "middleware",
  "handler",
  "handle",
  "up",
  "down",
]);

function withoutPrefix(token: string): string {
  return token.replace(/^(?:\.{0,2}\/)+/, "").replace(/^[@~]\//, "");
}

const ROUTE_FOLDER =
  /(?:^|\/)(?:app|pages|routes|api|functions|server|lambdas?|handlers?|migrations?)\//;
const LISTS_FILES = new Set([
  "fs",
  "node:fs",
  "fs/promises",
  "node:fs/promises",
  "glob",
  "fast-glob",
  "tinyglobby",
  "globby",
]);

interface OpaqueLoader {
  file: string;
  listsFiles: boolean;
  folders: Set<string>;
}

export class Evidence {
  private readonly mentionedPaths = new Map<string, string>();
  private readonly mentionedWords = new Map<string, string>();
  private readonly opaqueLoaders: OpaqueLoader[] = [];

  constructor(
    private readonly graph: DependencyGraph,
    liveness: Liveness,
  ) {
    for (const file of graph.files.all) {
      const isReference =
        REFERENCE_NAMES.test(file) ||
        REFERENCE_EXTENSIONS.has(path.posix.extname(file).toLowerCase());
      if (!isReference || LOCK_OR_OUTPUT.test(file)) continue;
      this.readTokens(graph.readText(file), file);
    }
    const loaded = [
      ...Array.from(liveness.reachedFiles(), (file) => graph.getNode(file)!),
      ...graph.getTestNodes().values(),
    ];
    for (const node of loaded) {
      const source = graph.files.relative(node.file);
      for (const token of node.strings) this.addMention(token, source);
      if (node.hasOpaqueImport) {
        this.opaqueLoaders.push({
          file: node.file,
          listsFiles: node.imports.some((name) => LISTS_FILES.has(name)),
          folders: new Set(
            Array.from(node.strings).flatMap((token) =>
              withoutPrefix(token).split("/"),
            ),
          ),
        });
      }
    }
  }

  private readTokens(text: string, source: string): void {
    const isManifest = /(?:^|\/)package\.json$/.test(source);
    const isCompilerConfig = /(?:^|\/)[jt]sconfig[\w.-]*\.json$/.test(source);
    if (isManifest || isCompilerConfig) return;
    for (const token of text.split(/[\s"'`=(){}<>,;|&[\]]+/)) {
      if (token.length > 1 && token.length <= 160) {
        this.addMention(token, source);
      }
    }
  }

  private addMention(token: string, source: string): void {
    if (!this.mentionedWords.has(token)) this.mentionedWords.set(token, source);
    const isPathLike = token.includes("/") || SOURCE_SUFFIX.test(token);
    if (!isPathLike || token.includes("://")) return;
    const cleaned = withoutPrefix(token);
    for (const candidate of [
      cleaned,
      cleaned.replace(SOURCE_SUFFIX, ""),
      cleaned.replace(/\.\w+$/, ""),
    ]) {
      if (candidate && !this.mentionedPaths.has(candidate)) {
        this.mentionedPaths.set(candidate, source);
      }
    }
  }

  private mentionOf(file: string): string | null {
    const relative = this.graph.files.relative(file);
    const stem = relative.replace(SOURCE_SUFFIX, "");
    const segments = stem.split("/");
    const name = path.posix.basename(relative);

    const exact = this.mentionedPaths.get(relative);
    if (exact && exact !== relative) return exact;
    for (let index = 0; index < segments.length - 1; index++) {
      const source = this.mentionedPaths.get(segments.slice(index).join("/"));
      if (source && source !== relative) return source;
    }
    const byName = this.mentionedWords.get(name);
    return byName && byName !== relative && !/^index\./.test(name)
      ? byName
      : null;
  }

  private loaderOf(file: string): string | null {
    const relative = this.graph.files.relative(file);
    const folders = relative.split("/").slice(0, -1);
    for (const loader of this.opaqueLoaders) {
      const directory = path.dirname(loader.file);
      const isNearby =
        loader.listsFiles &&
        this.graph.files.relative(directory).includes("/") &&
        file.startsWith(directory + path.sep);
      const isNamed = folders.some((folder) => loader.folders.has(folder));
      if (isNearby || isNamed) return this.graph.files.relative(loader.file);
    }
    return null;
  }

  forFile(file: string): string | null {
    const mention = this.mentionOf(file);
    if (mention) return `named in ${mention}`;
    const loader = this.loaderOf(file);
    if (loader) return `${loader} loads files by a name built at runtime`;

    const node = this.graph.getNode(file);
    if (node?.hasShebang) return "starts with #!, so it may be run directly";
    const relative = this.graph.files.relative(file);
    const folder = relative.match(STANDALONE_FOLDER)?.[1];
    if (folder) return `files in ${folder} are often run by hand or by a tool`;
    if (node?.isPartial) return "could not be parsed";
    if (node && node.exports.size === 0 && node.hasSideEffects) {
      return "runs code and exports nothing, so it may be started directly";
    }
    return null;
  }

  forExport(file: string, name: string): string | null {
    const relative = this.graph.files.relative(file);
    if (FRAMEWORK_EXPORTS.has(name) && ROUTE_FOLDER.test(relative)) {
      return "a framework may look for this name";
    }
    const stem = relative.replace(SOURCE_SUFFIX, "");
    const handler = this.mentionedWords.get(`${stem}.${name}`);
    if (handler) return `named in ${handler}`;
    const loader = this.loaderOf(file);
    return loader ? `${loader} loads files by a name built at runtime` : null;
  }

  forPackage(name: string): string | null {
    return this.mentionedWords.get(name) ?? null;
  }

  mentions(word: string): boolean {
    return this.mentionedWords.has(word);
  }
}
