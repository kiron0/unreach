import fg from "fast-glob";
import * as path from "path";
import type { DependencyNode, DynamicImportInfo } from "../../types/index.js";
import { ALWAYS_IGNORED, isAssetFile, isComponentFile } from "../file-kinds.js";
import type { DependencyGraph } from "../graph.js";
import type { ReachabilityState } from "./reachability-state.js";
import { extractPackageName, resolveDirnamePath } from "./utils.js";

const ALL = "*";

function entryFor(
  map: Map<string, Set<string>>,
  filePath: string,
): Set<string> {
  let entry = map.get(filePath);
  if (!entry) {
    entry = new Set();
    map.set(filePath, entry);
  }
  return entry;
}

class ReachabilityWalker {
  private readonly pendingFiles: string[] = [];
  private readonly pendingExports: Array<[string, string]> = [];
  private readonly seenExports = new Set<string>();

  constructor(
    private readonly graph: DependencyGraph,
    private readonly state: ReachabilityState,
  ) {}

  walk(filePath: string): void {
    this.reachFile(filePath);
    this.drain();
  }

  walkExternal(node: DependencyNode): void {
    this.readUsage(node);
    this.drain();
  }

  private drain(): void {
    while (this.pendingFiles.length > 0 || this.pendingExports.length > 0) {
      const file = this.pendingFiles.pop();
      if (file !== undefined) {
        this.readUsage(this.graph.getNode(file)!);
        continue;
      }
      const [owner, name] = this.pendingExports.pop()!;
      this.readExport(owner, name);
    }
  }

  private reachFile(filePath: string): void {
    if (this.state.reachableFiles.has(filePath)) return;
    const node = this.graph.getNode(filePath);
    if (!node) return;
    this.state.reachableFiles.add(filePath);
    this.pendingFiles.push(filePath);
    if (node.isEntryPoint) this.useExport(filePath, ALL);
  }

  private useExport(filePath: string, name: string): void {
    const key = `${filePath}\0${name}`;
    if (this.seenExports.has(key)) return;
    this.seenExports.add(key);
    this.pendingExports.push([filePath, name]);
  }

  private readExport(filePath: string, name: string): void {
    const node = this.graph.getNode(filePath);
    if (!node) return;

    if (name === ALL) {
      for (const exportName of node.exports.keys()) {
        if (exportName !== ALL) this.useExport(filePath, exportName);
      }
      for (const source of node.starReExports ?? []) {
        this.useImportedExport(source, filePath, ALL);
      }
      return;
    }

    const exportInfo = node.exports.get(name);
    if (exportInfo) {
      const local = exportInfo.localName ?? name;
      entryFor(this.state.reachableExports, filePath).add(name);
      if (node.functions.has(local)) {
        entryFor(this.state.reachableFunctions, filePath).add(local);
      }
      if (node.types.has(local)) {
        entryFor(this.state.usedTypes, filePath).add(local);
      }
      const reExport = node.reExports.get(name);
      if (reExport) {
        this.useImportedExport(
          reExport.sourceFile,
          filePath,
          reExport.exportedName,
        );
      }
      return;
    }

    if (name === "default") {
      this.useExport(filePath, ALL);
      return;
    }
    for (const source of node.starReExports ?? []) {
      this.useImportedExport(source, filePath, name);
    }
  }

  private useImportedExport(
    importPath: string,
    fromFile: string,
    name: string,
  ): void {
    const resolved = this.graph.resolveImport(importPath, fromFile);
    if (!resolved) return;
    this.reachFile(resolved);
    this.useExport(resolved, name);
  }

  private readUsage(node: DependencyNode): void {
    const { file } = node;
    const usedImports = entryFor(this.state.usedImports, file);

    for (const name of node.cssClasses) this.state.usedCSSClasses.add(name);
    for (const name of node.assetReferences ?? []) {
      this.state.usedAssets.add(name);
    }
    for (const name of node.variableReferences) {
      entryFor(this.state.reachableVariables, file).add(name);
    }

    for (const [importPath, info] of node.importDetails) {
      const resolved = this.graph.resolveImport(importPath, file);
      if (!resolved) {
        this.useUnresolved(importPath, file);
        usedImports.add(importPath);
        continue;
      }

      usedImports.add(importPath);
      this.reachFile(resolved);
      if (info.isNamespace || info.isDynamic || isComponentFile(resolved)) {
        this.useExport(resolved, ALL);
      }
      if (info.isDefault) this.useExport(resolved, "default");
      for (const name of [...info.specifiers, ...info.typeSpecifiers]) {
        this.useExport(resolved, name);
        entryFor(this.state.importedSymbols, file).add(name);
      }
    }

    for (const dynamicImport of node.dynamicImports) {
      this.readDynamicImport(dynamicImport, file);
    }
  }

  private useUnresolved(importPath: string, file: string): void {
    if (isAssetFile(importPath)) {
      this.state.usedAssets.add(path.basename(importPath.split(/[?#]/)[0]));
    }
    if (importPath.startsWith(".") || importPath.startsWith("/")) return;
    const packageName = extractPackageName(importPath);
    if (packageName) this.state.usedPackages.add(packageName);
  }

  private readDynamicImport(info: DynamicImportInfo, file: string): void {
    if (info.path.startsWith("__dirname")) {
      const target = resolveDirnamePath(info.path, file);
      if (target) this.reachPattern(target);
      return;
    }

    const isPattern = info.path.includes("${") || info.path.includes("*");
    if (!isPattern) return;
    if (!this.graph.isLocalImport(info.path, file)) {
      const packageName = extractPackageName(info.path.split("${")[0]);
      if (packageName) this.state.usedPackages.add(packageName);
      return;
    }
    this.reachPattern(
      info.path.startsWith(".")
        ? path.resolve(path.dirname(file), info.path)
        : info.path,
    );
  }

  private reachPattern(target: string): void {
    const pattern = target.replace(/\$\{[^}]*\}/g, "*").replace(/\\/g, "/");
    if (!pattern.includes("*")) {
      const resolved = this.graph.resolveImport(target, target);
      if (resolved) {
        this.reachFile(resolved);
        this.useExport(resolved, ALL);
      }
      return;
    }

    const firstWildcard = pattern.indexOf("*");
    const root = pattern.slice(0, pattern.lastIndexOf("/", firstWildcard));
    const suffix = pattern.slice(root.length + 1);
    if (!root) return;

    const escapedSuffix = suffix.replace(/[()[\]]/g, "\\$&");
    const files = fg.sync(
      [escapedSuffix, `${escapedSuffix}.*`, `${escapedSuffix}/index.*`],
      { cwd: root, absolute: true, ignore: ALWAYS_IGNORED, dot: true },
    );
    for (const file of files) {
      const normalized = path.normalize(file);
      this.reachFile(normalized);
      this.useExport(normalized, ALL);
    }
  }
}

export function markAllReachable(
  graph: DependencyGraph,
  state: ReachabilityState,
): void {
  const walker = new ReachabilityWalker(graph, state);
  for (const [file, node] of graph.getNodes()) {
    if (node.isEntryPoint) walker.walk(file);
  }
  for (const node of graph.getTestNodes().values()) {
    walker.walkExternal(node);
  }
}
