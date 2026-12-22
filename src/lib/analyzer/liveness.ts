import type { DependencyNode, SymbolUse } from "../../types/index.js";
import { isComponentFile } from "../file-kinds.js";
import type { DependencyGraph } from "../graph.js";
import { EVERYTHING } from "../module-reader.js";
import { extractPackageName } from "./utils.js";

export type Stage = "entry" | "test" | "review";

interface ImportTarget {
  importPath: string;
  imported: string;
}

type Task = () => void;

function keyOf(file: string, name: string): string {
  return `${file}\0${name}`;
}

export class Liveness {
  readonly packages = new Set<string>();
  private readonly files = new Map<string, Stage>();
  private readonly exports = new Map<string, Stage>();
  private readonly symbols = new Map<string, Stage>();
  private readonly seen = new Set<string>();
  private readonly importTargets = new Map<
    DependencyNode,
    Map<string, ImportTarget>
  >();
  private readonly tasks: Task[] = [];
  private stage: Stage = "entry";

  constructor(private readonly graph: DependencyGraph) {}

  fileStage(file: string): Stage | undefined {
    return this.files.get(file);
  }

  exportStage(file: string, name: string): Stage | undefined {
    return this.exports.get(keyOf(file, name));
  }

  symbolStage(file: string, name: string): Stage | undefined {
    return this.symbols.get(keyOf(file, name));
  }

  reachedFiles(): Iterable<string> {
    return this.files.keys();
  }

  startFromEntries(): void {
    for (const [file, node] of this.graph.getNodes()) {
      if (node.isEntryPoint) this.reachFile(file);
    }
    this.drain();
    for (const [file, node] of this.graph.getNodes()) {
      if (!this.files.has(file)) continue;
      for (const info of node.exports.values()) {
        if (info.isPublic) this.useExport(file, info.name, EVERYTHING);
      }
    }
    this.drain();
  }

  startFromTests(): void {
    this.stage = "test";
    for (const node of this.graph.getTestNodes().values()) {
      this.readModule(node);
      for (const info of node.importDetails.values()) {
        for (const { imported } of info.bindings) {
          this.useImported(node.file, info.path, imported, EVERYTHING);
        }
      }
    }
    this.drain();
  }

  startFromReview(files: string[], exports: Array<[string, string]>): void {
    this.stage = "review";
    for (const file of files) {
      this.reachFile(file);
      this.useExport(file, EVERYTHING, EVERYTHING);
    }
    for (const [file, name] of exports) this.useExport(file, name, EVERYTHING);
    this.drain();
  }

  keepExport(file: string, name: string): void {
    this.useExport(file, name, EVERYTHING);
    this.drain();
  }

  private drain(): void {
    for (let task = this.tasks.pop(); task; task = this.tasks.pop()) task();
  }

  private reachFile(file: string): void {
    if (this.files.has(file)) return;
    const node = this.graph.getNode(file);
    if (!node) return;
    this.files.set(file, this.stage);
    this.tasks.push(() => this.readModule(node));
    if (node.isEntryPoint) this.useExport(file, EVERYTHING, EVERYTHING);
  }

  private readModule(node: DependencyNode): void {
    const { file } = node;
    for (const [importPath, info] of node.importDetails) {
      const resolved = this.graph.resolveImport(importPath, file);
      if (!resolved) {
        this.usePackage(importPath);
        continue;
      }
      this.reachFile(resolved);
      if (isComponentFile(resolved)) {
        this.useExport(resolved, EVERYTHING, EVERYTHING);
      }
      for (const name of info.dynamicNames) {
        this.useExport(resolved, name, EVERYTHING);
      }
    }
    for (const pattern of node.importPatterns) {
      const isLocal =
        pattern.startsWith("__dirname") ||
        this.graph.isLocalImport(pattern, file);
      if (!isLocal) {
        this.usePackage(pattern.split("${")[0]);
        continue;
      }
      for (const match of this.graph.expandPattern(pattern, file)) {
        this.reachFile(match);
        this.useExport(match, EVERYTHING, EVERYTHING);
      }
    }
    this.useAllOf(node, node.uses.get(""));
  }

  private usePackage(importPath: string): void {
    if (/^[./]/.test(importPath)) return;
    const name = extractPackageName(importPath);
    if (name) this.packages.add(name);
  }

  private useAllOf(node: DependencyNode, uses: SymbolUse[] | undefined): void {
    for (const [symbol, member] of uses ?? []) {
      this.useSymbol(node, symbol, member);
    }
  }

  private targetsOf(node: DependencyNode): Map<string, ImportTarget> {
    let targets = this.importTargets.get(node);
    if (!targets) {
      targets = new Map();
      for (const [importPath, info] of node.importDetails) {
        for (const { local, imported } of info.bindings) {
          targets.set(local, { importPath, imported });
        }
      }
      this.importTargets.set(node, targets);
    }
    return targets;
  }

  private useSymbol(
    node: DependencyNode,
    symbol: string,
    member: string,
  ): void {
    const target = this.targetsOf(node).get(symbol);
    if (target) {
      this.useImported(node.file, target.importPath, target.imported, member);
      return;
    }
    const key = keyOf(node.file, symbol);
    if (this.symbols.has(key)) return;
    this.symbols.set(key, this.stage);
    this.tasks.push(() => this.useAllOf(node, node.uses.get(symbol)));
  }

  private useImported(
    fromFile: string,
    importPath: string,
    name: string,
    member: string,
  ): void {
    const resolved = this.graph.resolveImport(importPath, fromFile);
    if (!resolved) return;
    this.reachFile(resolved);
    if (name === EVERYTHING) this.useExport(resolved, member, EVERYTHING);
    else this.useExport(resolved, name, member);
  }

  private useExport(file: string, name: string, member: string): void {
    const key = `${file}\0${name}\0${member}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.tasks.push(() => this.readExport(file, name, member));
  }

  private readExport(file: string, name: string, member: string): void {
    const node = this.graph.getNode(file);
    if (!node) return;

    if (name === EVERYTHING) {
      for (const exportName of node.exports.keys()) {
        this.useExport(file, exportName, EVERYTHING);
      }
      for (const source of node.starReExports) {
        this.useImported(file, source, EVERYTHING, EVERYTHING);
      }
      return;
    }

    const info = node.exports.get(name);
    if (info) {
      const key = keyOf(file, name);
      if (!this.exports.has(key)) this.exports.set(key, this.stage);
      if (info.symbol) this.useSymbol(node, info.symbol, member);
      const reExport = node.reExports.get(name);
      if (reExport) {
        this.useImported(
          file,
          reExport.sourceFile,
          reExport.exportedName,
          member,
        );
      }
      return;
    }

    if (name === "default") {
      this.useExport(file, EVERYTHING, EVERYTHING);
      return;
    }
    for (const source of node.starReExports) {
      const resolved = this.graph.resolveImport(source, file);
      if (!resolved) continue;
      this.reachFile(resolved);
      this.useExport(resolved, name, member);
    }
  }
}
