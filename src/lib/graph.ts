import chalk from "chalk";
import fg from "fast-glob";
import * as fs from "fs";
import * as path from "path";
import type { DependencyNode } from "../types/index.js";
import { ProgressBar } from "../utils/progress.js";
import { AnalysisCache, type FileMetadata } from "./cache.js";
import type { UnreachConfig } from "./config.js";
import { ConfigLoader } from "./config.js";
import { CSSParser, type StyleSheet } from "./css-parser.js";
import {
  ALWAYS_IGNORED,
  BUILD_DIRECTORIES,
  COMPONENT_EXTENSIONS,
  DEFAULT_TEST_PATTERNS,
  FONT_EXTENSIONS,
  IMAGE_EXTENSIONS,
  isAssetFile,
  isDeclarationFile,
  isToolConfigFile,
  MARKUP_EXTENSIONS,
  SCRIPT_EXTENSIONS,
  STYLE_EXTENSIONS,
  toGlob,
} from "./file-kinds.js";
import { ASTParser } from "./parser.js";
import { findWorkspaceDirectories, ModuleResolver } from "./resolver.js";

const STATIC_DIRECTORIES = ["**/public/**", "**/static/**"];
const TOOL_DIRECTORY = /(?:^|\/)\.(?!\.?\/|vitepress\/|storybook\/)[^/]+\//;

export interface MarkupUsage {
  tokens: Set<string>;
  assets: Set<string>;
}

export class DependencyGraph {
  private readonly nodes = new Map<string, DependencyNode>();
  private readonly testNodes = new Map<string, DependencyNode>();
  private readonly styleSheets = new Map<string, StyleSheet>();
  private readonly markup: MarkupUsage = {
    tokens: new Set(),
    assets: new Set(),
  };
  private assetFiles: string[] = [];
  private readonly parser: ASTParser;
  private readonly cwd: string;
  private readonly config: UnreachConfig | null;
  private readonly configLoader: ConfigLoader;
  private readonly resolver: ModuleResolver;
  private readonly maxFileSize: number;
  private readonly workspaceDirectories: string[];
  private cache: AnalysisCache | null = null;
  private cacheStats = { hits: 0, misses: 0 };

  constructor(cwd: string = process.cwd(), config?: UnreachConfig) {
    this.cwd = cwd;
    this.config = config ?? null;
    this.maxFileSize = config?.maxFileSize ?? 10 * 1024 * 1024;
    this.parser = new ASTParser(undefined, this.maxFileSize);
    this.configLoader = new ConfigLoader(cwd);
    this.workspaceDirectories = findWorkspaceDirectories(cwd);
    this.resolver = new ModuleResolver(cwd, (file) => this.nodes.has(file));
  }

  private get testPatterns(): string[] {
    const detection = this.config?.testFileDetection;
    if (detection?.enabled === false) return [];
    return detection?.patterns ?? DEFAULT_TEST_PATTERNS;
  }

  private get ignorePatterns(): string[] {
    return [
      ...ALWAYS_IGNORED,
      ...BUILD_DIRECTORIES.map((directory) => `${directory}/**`),
      ...["dist", ".next", ".nuxt", ".output", ".svelte-kit", "coverage"].map(
        (directory) => `**/${directory}/**`,
      ),
      ...this.workspaceDirectories.flatMap((workspace) =>
        BUILD_DIRECTORIES.map(
          (directory) =>
            `${path.relative(this.cwd, workspace).replace(/\\/g, "/")}/${directory}/**`,
        ),
      ),
      ...(this.config?.excludePatterns ?? []),
    ];
  }

  private async findFiles(
    patterns: string[],
    ignore: string[] = this.ignorePatterns,
  ): Promise<string[]> {
    const files = await fg(patterns, {
      cwd: this.cwd,
      absolute: true,
      dot: true,
      ignore,
      followSymbolicLinks: false,
      suppressErrors: true,
    });
    const excluded = this.config?.excludePatterns ?? [];
    return files
      .map((file) => path.normalize(file))
      .filter(
        (file) =>
          !TOOL_DIRECTORY.test(
            path.relative(this.cwd, file).replace(/\\/g, "/"),
          ) && !this.configLoader.shouldExcludeFile(file, excluded),
      )
      .sort();
  }

  async build(
    entryPoints: string[],
    showProgress: boolean = true,
    incremental: boolean = true,
    verbose: boolean = false,
  ): Promise<void> {
    this.cache = incremental ? new AnalysisCache(this.cwd) : null;
    this.parser.setCache(this.cache);

    const testPatterns = this.testPatterns;
    const [sourceFiles, testFiles] = await Promise.all([
      this.findFiles(
        [toGlob(SCRIPT_EXTENSIONS), toGlob(COMPONENT_EXTENSIONS)],
        [...this.ignorePatterns, ...testPatterns],
      ),
      testPatterns.length > 0
        ? this.findFiles(testPatterns).then((files) =>
            files.filter((file) =>
              SCRIPT_EXTENSIONS.includes(path.extname(file)),
            ),
          )
        : Promise.resolve([]),
    ]);

    const entries = entryPoints.map((entry) => path.resolve(this.cwd, entry));
    const primary = new Set([...sourceFiles, ...entries]);
    const files = [
      ...primary,
      ...testFiles.filter((file) => !primary.has(file)),
    ];
    const previous = this.cache?.loadCache() ?? new Map<string, FileMetadata>();
    const metadata = new Map<string, FileMetadata>();
    const progressBar = showProgress ? new ProgressBar(files.length) : null;
    let errors = 0;

    files.forEach((file, index) => {
      const known = this.cache?.getFileMetadata(file, previous.get(file));
      if (known) metadata.set(file, known);

      const isUnchanged =
        known !== undefined &&
        known !== null &&
        previous.get(file)?.hash === known.hash;
      const node = this.parser.parseFile(file, incremental, known?.hash);
      this.cacheStats[isUnchanged ? "hits" : "misses"]++;

      if (node) {
        (primary.has(file) ? this.nodes : this.testNodes).set(file, node);
      }
      errors += node && !node.isPartial ? 0 : 1;
      if (progressBar) {
        progressBar.setCurrentFile(path.relative(this.cwd, file));
        progressBar.update(index + 1, errors);
      }
    });
    progressBar?.finish();
    this.reportFailures(verbose);

    this.dropPlainMarkdown();
    this.markEntryPoints(entries);
    await this.readProjectAssets();

    if (this.cache) {
      this.cache.saveCache(metadata);
      this.cache.prune(metadata.keys());
    }
  }

  private reportFailures(verbose: boolean): void {
    const failures = this.parser.takeFailures();
    if (failures.length === 0) return;
    console.warn(
      chalk.yellow(
        `\n⚠️  Could not fully parse ${failures.length} file(s). Their imports still count as used, but nothing inside them is reported.`,
      ),
    );
    if (!verbose) {
      console.warn(chalk.gray("   Run with --verbose to list them.\n"));
      return;
    }
    for (const { file, error } of failures) {
      console.warn(
        chalk.gray(`   • ${path.relative(this.cwd, file)}: ${error.message}`),
      );
    }
  }

  private dropPlainMarkdown(): void {
    for (const [file, node] of this.nodes) {
      if (!/\.mdx?$/.test(file)) continue;
      if (node.imports.length === 0) this.nodes.delete(file);
      else node.isEntryPoint = true;
    }
  }

  private markEntryPoints(entries: string[]): void {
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

  private async readProjectAssets(): Promise<void> {
    const [styleFiles, assetFiles] = await Promise.all([
      this.findFiles([toGlob(STYLE_EXTENSIONS)]),
      this.findFiles(
        [toGlob([...IMAGE_EXTENSIONS, ...FONT_EXTENSIONS])],
        [...this.ignorePatterns, ...STATIC_DIRECTORIES],
      ),
    ]);
    for (const file of styleFiles) {
      if (this.isTooLarge(file)) continue;
      this.styleSheets.set(file, CSSParser.readStyleSheet(file));
    }
    this.assetFiles = assetFiles;
    if (styleFiles.length === 0 && assetFiles.length === 0) return;

    const markupFiles = await this.findFiles([
      toGlob([...MARKUP_EXTENSIONS, ".json", ".webmanifest"]),
    ]);
    for (const file of markupFiles) {
      if (this.isTooLarge(file)) continue;
      let content: string;
      try {
        content = fs.readFileSync(file, "utf-8");
      } catch {
        continue;
      }
      for (const token of content.split(/[\s"'`={}()<>,;[\]]+/)) {
        if (isAssetFile(token)) {
          this.markup.assets.add(path.basename(token.split(/[?#]/)[0]));
        } else if (!file.endsWith(".json")) {
          this.markup.tokens.add(token);
        }
      }
    }
  }

  private isTooLarge(file: string): boolean {
    try {
      return fs.statSync(file).size > this.maxFileSize;
    } catch {
      return true;
    }
  }

  getNodes(): Map<string, DependencyNode> {
    return this.nodes;
  }

  getTestNodes(): Map<string, DependencyNode> {
    return this.testNodes;
  }

  getNode(filePath: string): DependencyNode | undefined {
    return this.nodes.get(path.normalize(filePath));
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

  isTestFile(filePath: string): boolean {
    return this.configLoader.shouldExcludeFile(filePath, this.testPatterns);
  }

  clearResolutionCache(): void {
    this.resolver.clear();
  }

  getAllFiles(): string[] {
    return Array.from(this.nodes.keys());
  }

  getCSSFiles(): Map<string, Set<string>> {
    return new Map(
      Array.from(this.styleSheets, ([file, sheet]) => [
        file,
        new Set(sheet.classes.keys()),
      ]),
    );
  }

  getStyleSheets(): Map<string, StyleSheet> {
    return this.styleSheets;
  }

  getMarkupUsage(): MarkupUsage {
    return this.markup;
  }

  getAssetFiles(): string[] {
    return this.assetFiles;
  }

  getCacheStats(): { hits: number; misses: number } {
    return this.cacheStats;
  }

  clearMemory(): void {
    this.clearResolutionCache();
  }
}
