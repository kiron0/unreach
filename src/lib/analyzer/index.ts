import * as fs from "fs";
import * as path from "path";
import type { ScanResult } from "../../types/index.js";
import type { UnreachConfig } from "../config.js";
import { ConfigLoader } from "../config.js";
import { DependencyGraph } from "../graph.js";
import {
  findDependent,
  markPeersOfUsedPackages,
  markToolPackages,
} from "./build-tools.js";
import { Evidence } from "./evidence.js";
import { findUnusedAssets } from "./finders/asset-finder.js";
import { findUnusedConfigs } from "./finders/config-finder.js";
import { findUnusedCSSClasses } from "./finders/css-finder.js";
import { findUnusedPackages } from "./finders/package-finder.js";
import { findUnusedScripts } from "./finders/script-finder.js";
import { CodeInspector } from "./findings.js";
import { applyIgnores } from "./ignore-filter.js";
import { Liveness } from "./liveness.js";
import { extractPackageName } from "./utils.js";

export class ReachabilityAnalyzer {
  private readonly config: UnreachConfig | null;
  private readonly configLoader: ConfigLoader;

  constructor(
    private readonly graph: DependencyGraph,
    private readonly cwd: string = process.cwd(),
    config?: UnreachConfig,
  ) {
    this.config = config ?? null;
    this.configLoader = new ConfigLoader(cwd);
  }

  analyze(): ScanResult {
    const { graph, cwd } = this;
    const rules = this.config?.rules;
    const isOn = (rule: keyof NonNullable<typeof rules>) =>
      rules?.[rule] !== false;

    const liveness = new Liveness(graph);
    liveness.startFromEntries();
    this.keepIgnoredExports(liveness);
    liveness.startFromTests();
    const loaded = [
      ...Array.from(liveness.reachedFiles(), (file) => graph.getNode(file)!),
      ...graph.getTestNodes().values(),
    ];

    let evidence: Evidence | null = null;
    const askEvidence = () => (evidence ??= new Evidence(graph, liveness));

    const usedPackages = this.findUsedPackages(liveness);
    const unusedPackages = isOn("unusedPackages")
      ? this.findPackages(usedPackages, askEvidence)
      : [];
    const code = new CodeInspector(graph, liveness, askEvidence).inspect();

    const result: ScanResult = {
      unusedPackages,
      unusedImports: isOn("unusedImports") ? code.unusedImports : [],
      unusedExports: isOn("unusedExports") ? code.unusedExports : [],
      unusedFunctions: isOn("unusedFunctions") ? code.unusedFunctions : [],
      unusedVariables: isOn("unusedVariables") ? code.unusedVariables : [],
      unusedFiles: isOn("unusedFiles") ? code.unusedFiles : [],
      unusedConfigs: isOn("unusedConfigs")
        ? findUnusedConfigs(
            cwd,
            loaded.some((node) => node.hasDecorators),
            usedPackages,
          )
        : [],
      unusedScripts: isOn("unusedScripts")
        ? findUnusedScripts(graph, usedPackages)
        : [],
      unusedTypes: isOn("unusedTypes") ? code.unusedTypes : [],
      unusedCSSClasses: isOn("unusedCSSClasses")
        ? findUnusedCSSClasses(graph, loaded, usedPackages)
        : [],
      unusedAssets: isOn("unusedAssets") ? findUnusedAssets(graph, loaded) : [],
    };
    return applyIgnores(result, this.config, this.configLoader);
  }

  private keepIgnoredExports(liveness: Liveness): void {
    const patterns = this.config?.ignore?.exports ?? [];
    if (patterns.length === 0) return;
    for (const [file, node] of this.graph.getNodes()) {
      if (!liveness.fileStage(file)) continue;
      const isFileIgnored = this.configLoader.shouldExcludeFile(file, patterns);
      for (const name of node.exports.keys()) {
        if (
          isFileIgnored ||
          this.configLoader.matchesIgnorePattern(name, patterns)
        ) {
          liveness.keepExport(file, name);
        }
      }
    }
  }

  private findUsedPackages(liveness: Liveness): Set<string> {
    const { graph, cwd } = this;
    const used = new Set(liveness.packages);
    markToolPackages(graph, used);
    if (graph.getAllFiles().some((file) => /\.[cm]?tsx?$/.test(file))) {
      used.add("typescript");
    }
    for (const sheet of graph.getStyleSheets().values()) {
      for (const importPath of sheet.packages) {
        const name = extractPackageName(importPath);
        if (name) used.add(name);
      }
    }
    markPeersOfUsedPackages(cwd, used);
    return used;
  }

  private findPackages(
    usedPackages: Set<string>,
    askEvidence: () => Evidence,
  ): ScanResult["unusedPackages"] {
    const suspects = findUnusedPackages(this.cwd, usedPackages);
    if (suspects.length === 0) return [];
    for (const { name } of suspects) {
      if (askEvidence().forPackage(name)) usedPackages.add(name);
    }
    markPeersOfUsedPackages(this.cwd, usedPackages);

    const isInstalled = fs.existsSync(path.join(this.cwd, "node_modules"));
    return findUnusedPackages(this.cwd, usedPackages, (name) => {
      if (!isInstalled) {
        return "dependencies are not installed, so its commands could not be checked";
      }
      const host = findDependent(this.cwd, name, usedPackages);
      return host ? `${host} depends on it, so it may pin a version` : null;
    });
  }

  clearMemory(): void {
    this.graph.clearMemory();
  }
}
