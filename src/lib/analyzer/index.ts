import type { ScanResult } from "../../types/index.js";
import type { UnreachConfig } from "../config.js";
import { ConfigLoader } from "../config.js";
import { DependencyGraph } from "../graph.js";
import {
  markBuildToolsAndConfigs,
  markPeersOfUsedPackages,
} from "./build-tools.js";
import {
  findUnusedAssets,
  findUnusedConfigs,
  findUnusedCSSClasses,
  findUnusedExports,
  findUnusedFiles,
  findUnusedFunctions,
  findUnusedImports,
  findUnusedPackages,
  findUnusedScripts,
  findUnusedTypes,
  findUnusedVariables,
} from "./finders/index.js";
import { applyIgnores } from "./ignore-filter.js";
import {
  createReachabilityState,
  type ReachabilityState,
} from "./reachability-state.js";
import { markAllReachable } from "./reachability.js";
import { extractPackageName } from "./utils.js";

export class ReachabilityAnalyzer {
  private readonly graph: DependencyGraph;
  private readonly cwd: string;
  private readonly config: UnreachConfig | null;
  private readonly configLoader: ConfigLoader;
  private state: ReachabilityState = createReachabilityState();

  constructor(
    graph: DependencyGraph,
    cwd: string = process.cwd(),
    config?: UnreachConfig,
  ) {
    this.graph = graph;
    this.cwd = cwd;
    this.config = config ?? null;
    this.configLoader = new ConfigLoader(cwd);
  }

  analyze(): ScanResult {
    this.state = createReachabilityState();
    const { graph, cwd, state } = this;
    const rules = this.config?.rules;

    markBuildToolsAndConfigs(cwd, state.usedPackages, state.reachableFiles);
    markAllReachable(graph, state);
    this.markPackagesUsedByLanguage();
    markPeersOfUsedPackages(cwd, state.usedPackages);

    const unusedFiles = findUnusedFiles(graph, state.reachableFiles);
    const deadFiles = new Set(unusedFiles.map(({ file }) => file));
    const run = <T extends object>(
      isEnabled: boolean | undefined,
      find: () => T[],
    ): T[] =>
      isEnabled === false
        ? []
        : find().filter((item) => {
            const { file } = item as { file?: string };
            return !file || !deadFiles.has(file);
          });

    const result: ScanResult = {
      unusedPackages: run(rules?.unusedPackages, () =>
        findUnusedPackages(cwd, state.usedPackages),
      ),
      unusedImports: run(rules?.unusedImports, () =>
        findUnusedImports(
          graph,
          state.reachableFiles,
          state.usedImports,
          state.importedSymbols,
        ),
      ),
      unusedExports: run(rules?.unusedExports, () =>
        findUnusedExports(graph, state.reachableExports),
      ),
      unusedFunctions: run(rules?.unusedFunctions, () =>
        findUnusedFunctions(
          graph,
          state.reachableFunctions,
          state.reachableExports,
        ),
      ),
      unusedVariables: run(rules?.unusedVariables, () =>
        findUnusedVariables(
          graph,
          state.reachableFiles,
          state.reachableVariables,
        ),
      ),
      unusedFiles: rules?.unusedFiles === false ? [] : unusedFiles,
      unusedConfigs: run(rules?.unusedConfigs, () =>
        findUnusedConfigs(cwd, graph, state.reachableFiles, state.usedPackages),
      ),
      unusedScripts: run(rules?.unusedScripts, () =>
        findUnusedScripts(cwd, state.usedPackages),
      ),
      unusedTypes: run(rules?.unusedTypes, () =>
        findUnusedTypes(
          graph,
          state.reachableFiles,
          state.usedTypes,
          state.reachableExports,
        ),
      ),
      unusedCSSClasses: run(rules?.unusedCSSClasses, () =>
        findUnusedCSSClasses(graph, state.usedCSSClasses),
      ),
      unusedAssets: run(rules?.unusedAssets, () =>
        findUnusedAssets(graph, state.usedAssets),
      ),
    };

    return applyIgnores(result, this.config, this.configLoader);
  }

  private markPackagesUsedByLanguage(): void {
    const { usedPackages } = this.state;
    if (this.graph.getAllFiles().some((file) => /\.[cm]?tsx?$/.test(file))) {
      usedPackages.add("typescript");
    }
    for (const sheet of this.graph.getStyleSheets().values()) {
      for (const importPath of sheet.packages) {
        const packageName = extractPackageName(importPath);
        if (packageName) usedPackages.add(packageName);
      }
    }
  }

  clearMemory(): void {
    this.state = createReachabilityState();
  }
}
