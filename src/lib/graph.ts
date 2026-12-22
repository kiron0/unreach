import chalk from "chalk";
import * as fs from "fs";
import * as path from "path";
import type { DependencyNode } from "../types/index.js";
import { ProgressBar } from "../utils/progress.js";
import {
  AnalysisCache,
  isSameStamp,
  stampOf,
  type CacheEntry,
} from "./cache.js";
import type { UnreachConfig } from "./config.js";
import { ConfigLoader } from "./config.js";
import { CSSParser, type StyleSheet } from "./css-parser.js";
import {
  COMPONENT_EXTENSIONS,
  DEFAULT_TEST_PATTERNS,
  FONT_EXTENSIONS,
  IMAGE_EXTENSIONS,
  isDeclarationFile,
  isToolConfigFile,
  SCRIPT_EXTENSIONS,
  STYLE_EXTENSIONS,
} from "./file-kinds.js";
import { parseFiles } from "./parse-pool.js";
import { ProjectFiles } from "./project-files.js";
import { ModuleResolver } from "./resolver.js";

const STATIC_DIRECTORIES = ["**/public/**", "**/static/**"];
const SOURCE_EXTENSIONS = [...SCRIPT_EXTENSIONS, ...COMPONENT_EXTENSIONS];

export class DependencyGraph {
  private projectFiles: ProjectFiles | undefined;
  readonly unreadable = new Map<string, string>();
  private readonly nodes = new Map<string, DependencyNode>();
  private readonly testNodes = new Map<string, DependencyNode>();
  private readonly outsideNodes = new Set<string>();
  private readonly styleSheets = new Map<string, StyleSheet>();
  private readonly config: UnreachConfig | null;
  private readonly configLoader: ConfigLoader;
  private moduleResolver: ModuleResolver | undefined;
  private readonly maxFileSize: number;
  private cacheStats = { hits: 0, misses: 0 };

  constructor(
    private readonly cwd: string = process.cwd(),
    config?: UnreachConfig,
    files?: ProjectFiles,
  ) {
    this.config = config ?? null;
    this.maxFileSize = config?.maxFileSize ?? 10 * 1024 * 1024;
    this.configLoader = new ConfigLoader(cwd);
    this.projectFiles = files;
  }

  get files(): ProjectFiles {
    return (this.projectFiles ??= new ProjectFiles(this.cwd));
  }

  private get resolver(): ModuleResolver {
    return (this.moduleResolver ??= new ModuleResolver(
      this.cwd,
      (file) => this.nodes.has(file),
      this.files.workspaces.map((directory) => this.files.absolute(directory)),
    ));
  }

  private get testPatterns(): string[] {
    const detection = this.config?.testFileDetection;
    if (detection?.enabled === false) return [];
    return detection?.patterns ?? DEFAULT_TEST_PATTERNS;
  }

  private isExcluded(file: string): boolean {
    return this.configLoader.shouldExcludeFile(
      file,
      this.config?.excludePatterns ?? [],
    );
  }

  private select(extensions: string[]): string[] {
    return this.files
      .withExtensions(extensions)
      .map((file) => this.files.absolute(file))
      .filter((file) => !this.isExcluded(file));
  }

  async build(
    entryPoints: string[],
    showProgress: boolean = true,
    incremental: boolean = true,
    verbose: boolean = false,
  ): Promise<void> {
    const entries = new Set(
      entryPoints.map((entry) => path.resolve(this.cwd, entry)),
    );
    const cache = incremental ? new AnalysisCache(this.cwd) : null;
    const known = cache?.load() ?? new Map<string, CacheEntry>();
    const fresh = new Map<string, CacheEntry>();

    await this.addFiles(
      [...new Set([...this.select(SOURCE_EXTENSIONS), ...entries])],
      entries,
      known,
      fresh,
      showProgress,
    );
    for (
      let missing = this.findImportedOutsiders();
      missing.length > 0;
      missing = this.findImportedOutsiders()
    ) {
      for (const file of missing) this.outsideNodes.add(file);
      await this.addFiles(missing, entries, known, fresh, false);
      this.resolver.clear();
    }

    this.sortNodes(this.nodes);
    this.sortNodes(this.testNodes);
    this.dropPlainMarkdown();
    this.markEntryPoints(entries);
    for (const file of this.select(STYLE_EXTENSIONS)) {
      this.styleSheets.set(file, CSSParser.readStyleSheet(file));
    }
    this.reportUnreadable(verbose);

    const isUnchanged =
      this.cacheStats.misses === 0 && fresh.size === known.size;
    if (cache && !isUnchanged) cache.save([...fresh.values()]);
  }

  private async addFiles(
    files: string[],
    entries: Set<string>,
    known: Map<string, CacheEntry>,
    fresh: Map<string, CacheEntry>,
    showProgress: boolean,
  ): Promise<void> {
    const pending: string[] = [];
    const stamps = new Map<string, NonNullable<ReturnType<typeof stampOf>>>();
    const place = (file: string, node: DependencyNode) => {
      const isTest =
        !entries.has(file) &&
        this.configLoader.shouldExcludeFile(file, this.testPatterns);
      (isTest ? this.testNodes : this.nodes).set(file, node);
    };

    for (const file of files) {
      const stamp = stampOf(file);
      if (!stamp) continue;
      const cached = known.get(file);
      if (cached && isSameStamp(cached.stamp, stamp)) {
        this.cacheStats.hits++;
        fresh.set(file, cached);
        place(file, cached.node);
      } else {
        this.cacheStats.misses++;
        stamps.set(file, stamp);
        pending.push(file);
      }
    }

    const progressBar =
      showProgress && pending.length > 0
        ? new ProgressBar(pending.length)
        : null;
    let done = 0;
    await parseFiles(pending, this.maxFileSize, (file, { node, error }) => {
      if (error) this.unreadable.set(file, error);
      if (node) {
        place(file, node);
        if (!error) fresh.set(file, { stamp: stamps.get(file)!, node });
      }
      progressBar?.setCurrentFile(path.relative(this.cwd, file));
      progressBar?.update(++done, this.unreadable.size);
    });
    progressBar?.finish();
  }

  private findImportedOutsiders(): string[] {
    const found = new Set<string>();
    for (const [file, node] of [...this.nodes, ...this.testNodes]) {
      for (const importPath of node.imports) {
        if (this.resolver.resolve(importPath, file)) continue;
        if (!this.resolver.isLocal(importPath, file)) continue;
        const target = this.resolver.resolveOnDisk(importPath, file);
        if (
          target &&
          SOURCE_EXTENSIONS.includes(path.extname(target)) &&
          !this.testNodes.has(target) &&
          !this.outsideNodes.has(target) &&
          !this.isExcluded(target) &&
          !target.includes(`${path.sep}node_modules${path.sep}`)
        ) {
          found.add(target);
        }
      }
    }
    return [...found];
  }

  private reportUnreadable(verbose: boolean): void {
    if (this.unreadable.size === 0) return;
    console.warn(
      chalk.yellow(
        `\n⚠️  Could not fully read ${this.unreadable.size} file(s). Their imports still count as used, but nothing inside them is reported.`,
      ),
    );
    if (!verbose) {
      console.warn(chalk.gray("   Run with --verbose to list them.\n"));
      return;
    }
    for (const [file, error] of this.unreadable) {
      console.warn(
        chalk.gray(`   • ${path.relative(this.cwd, file)}: ${error}`),
      );
    }
  }

  private sortNodes(nodes: Map<string, DependencyNode>): void {
    const sorted = [...nodes].sort(([a], [b]) => (a < b ? -1 : 1));
    nodes.clear();
    for (const [file, node] of sorted) nodes.set(file, node);
  }

  private dropPlainMarkdown(): void {
    for (const [file, node] of this.nodes) {
      if (!/\.mdx?$/.test(file)) continue;
      if (node.imports.length === 0) this.nodes.delete(file);
      else node.isEntryPoint = true;
    }
  }

  private markEntryPoints(entries: Set<string>): void {
    for (const entry of entries) {
      const node = this.nodes.get(entry);
      if (node) node.isEntryPoint = true;
    }
    for (const [file, node] of this.nodes) {
      if (
        isDeclarationFile(file) ||
        isToolConfigFile(file) ||
        this.configLoader.shouldExcludeFile(file, [
          ...DEFAULT_TEST_PATTERNS,
          ...STATIC_DIRECTORIES,
        ])
      ) {
        node.isEntryPoint = true;
      }
    }
  }

  markUnimportedAsEntryPoints(): string[] {
    const imported = new Set<string>();
    for (const [file, node] of this.nodes) {
      for (const importPath of node.imports) {
        const resolved = this.resolveImport(importPath, file);
        if (resolved && resolved !== file) imported.add(resolved);
      }
    }
    const roots: string[] = [];
    for (const [file, node] of this.nodes) {
      if (imported.has(file) || node.isEntryPoint) continue;
      node.isEntryPoint = true;
      roots.push(file);
    }
    return roots;
  }

  getNodes(): Map<string, DependencyNode> {
    return this.nodes;
  }

  getTestNodes(): Map<string, DependencyNode> {
    return this.testNodes;
  }

  getNode(filePath: string): DependencyNode | undefined {
    return this.nodes.get(filePath);
  }

  isReportable(filePath: string): boolean {
    const node = this.nodes.get(filePath);
    return (
      node !== undefined && !node.isPartial && !this.outsideNodes.has(filePath)
    );
  }

  resolveImport(importPath: string, fromFile: string): string | null {
    return this.resolver.resolve(importPath, fromFile);
  }

  resolveOnDisk(importPath: string, fromFile: string): string | null {
    return this.resolver.resolveOnDisk(importPath, fromFile);
  }

  isLocalImport(importPath: string, fromFile: string): boolean {
    return this.resolver.isLocal(importPath, fromFile);
  }

  expandPattern(pattern: string, fromFile: string): string[] {
    return this.resolver.expandPattern(pattern, fromFile, this.nodes.keys());
  }

  getAllFiles(): string[] {
    return Array.from(this.nodes.keys());
  }

  getStyleSheets(): Map<string, StyleSheet> {
    return this.styleSheets;
  }

  getAssetFiles(): string[] {
    return this.select([...IMAGE_EXTENSIONS, ...FONT_EXTENSIONS]).filter(
      (file) => !this.configLoader.shouldExcludeFile(file, STATIC_DIRECTORIES),
    );
  }

  readText(file: string): string {
    try {
      const target = this.files.absolute(file);
      if (fs.statSync(target).size > this.maxFileSize) return "";
      return fs.readFileSync(target, "utf-8");
    } catch {
      return "";
    }
  }

  getCacheStats(): { hits: number; misses: number } {
    return this.cacheStats;
  }

  clearMemory(): void {
    this.resolver.clear();
  }
}
