import type {
  DependencyNode,
  ModuleSymbol,
  ScanResult,
  SymbolKind,
  Verdict,
} from "../../types/index.js";
import { isComponentFile } from "../file-kinds.js";
import type { DependencyGraph } from "../graph.js";
import { ANONYMOUS_DEFAULT, EVERYTHING } from "../module-reader.js";
import type { Evidence } from "./evidence.js";
import type { Liveness } from "./liveness.js";

type CodeFindings = Pick<
  ScanResult,
  | "unusedFiles"
  | "unusedExports"
  | "unusedImports"
  | "unusedFunctions"
  | "unusedVariables"
  | "unusedTypes"
>;

type SymbolFindings = Pick<
  CodeFindings,
  "unusedFunctions" | "unusedVariables" | "unusedTypes"
>;

const TYPE_KINDS = new Set<SymbolKind>(["interface", "type", "enum"]);
const ONLY_TESTS = "only tests use it";
const ONLY_UNUSED = "only used by other unused code";
const NEEDED_BY_REVIEW = "used by code that needs a check first";

interface DeadExport {
  file: string;
  name: string;
}

export class CodeInspector {
  private readonly deadFiles: string[];
  private readonly deadExports: DeadExport[] = [];
  private readonly fileReasons = new Map<string, string>();
  private readonly exportReasons = new Map<string, string>();
  private readonly imported = new Set<string>();

  constructor(
    private readonly graph: DependencyGraph,
    private readonly liveness: Liveness,
    private readonly evidence: () => Evidence,
  ) {
    this.deadFiles = graph
      .getAllFiles()
      .filter((file) => !liveness.fileStage(file));
    for (const [file, node] of graph.getNodes()) {
      if (!liveness.fileStage(file) || !this.canInspectExports(file, node)) {
        continue;
      }
      for (const name of node.exports.keys()) {
        if (!liveness.exportStage(file, name)) {
          this.deadExports.push({ file, name });
        }
      }
    }
  }

  inspect(): CodeFindings {
    this.askForEvidence();
    if (this.deadExports.length > 0) this.indexImports();
    const { unusedExports, unusedTypes } = this.findExports();
    const symbols = this.findSymbols();
    return {
      unusedFiles: this.findFiles(),
      unusedExports,
      unusedImports: this.findImports(),
      unusedFunctions: symbols.unusedFunctions,
      unusedVariables: symbols.unusedVariables,
      unusedTypes: [...unusedTypes, ...symbols.unusedTypes],
    };
  }

  private canInspectExports(file: string, node: DependencyNode): boolean {
    return (
      !node.isEntryPoint &&
      this.graph.isReportable(file) &&
      !isComponentFile(file)
    );
  }

  private askForEvidence(): void {
    for (const file of this.deadFiles) {
      const reason = this.evidence().forFile(file);
      if (reason) this.fileReasons.set(file, reason);
    }
    for (const { file, name } of this.deadExports) {
      const reason = this.evidence().forExport(file, name);
      if (reason) this.exportReasons.set(`${file}\0${name}`, reason);
    }
    this.liveness.startFromReview(
      [...this.fileReasons.keys()],
      this.deadExports
        .filter(({ file, name }) => this.exportReasons.has(`${file}\0${name}`))
        .map(({ file, name }) => [file, name]),
    );
  }

  private indexImports(): void {
    for (const [file, node] of this.graph.getNodes()) {
      for (const [importPath, info] of node.importDetails) {
        const target = this.graph.resolveImport(importPath, file);
        if (!target) continue;
        for (const { imported, local } of info.bindings) {
          if (imported !== EVERYTHING) {
            this.imported.add(`${target}\0${imported}`);
            continue;
          }
          for (const uses of node.uses.values()) {
            for (const [symbol, member] of uses) {
              if (symbol === local) this.imported.add(`${target}\0${member}`);
            }
          }
        }
      }
      for (const { sourceFile, exportedName } of node.reExports.values()) {
        const target = this.graph.resolveImport(sourceFile, file);
        if (target) this.imported.add(`${target}\0${exportedName}`);
      }
    }
  }

  private findFiles(): CodeFindings["unusedFiles"] {
    const found: CodeFindings["unusedFiles"] = [];
    for (const file of this.graph.getAllFiles()) {
      if (!this.graph.isReportable(file) && !this.fileReasons.has(file)) {
        continue;
      }
      const stage = this.liveness.fileStage(file);
      if (stage === "entry") continue;
      const reason =
        this.fileReasons.get(file) ??
        (stage === "test"
          ? ONLY_TESTS
          : stage === "review"
            ? NEEDED_BY_REVIEW
            : undefined);
      found.push({ file, ...this.verdict(reason) });
    }
    return found;
  }

  private findExports(): Pick<CodeFindings, "unusedExports" | "unusedTypes"> {
    const unusedExports: CodeFindings["unusedExports"] = [];
    const unusedTypes: CodeFindings["unusedTypes"] = [];

    for (const [file, node] of this.graph.getNodes()) {
      if (
        this.liveness.fileStage(file) !== "entry" ||
        !this.canInspectExports(file, node)
      ) {
        continue;
      }
      for (const [name, info] of node.exports) {
        const stage = this.liveness.exportStage(file, name);
        if (stage === "entry") continue;
        const position = { line: info.line, column: info.column };
        const symbol = info.symbol && node.symbols.get(info.symbol);
        const verdict = this.exportVerdict(node, name, info.symbol);

        if (symbol && TYPE_KINDS.has(symbol.kind)) {
          if (verdict.action === "unexport") continue;
          unusedTypes.push({
            file,
            typeName: name,
            typeKind: symbol.kind as "interface" | "type" | "enum",
            ...position,
            ...verdict,
          });
          continue;
        }
        const localName =
          info.symbol &&
          info.symbol !== name &&
          info.symbol !== ANONYMOUS_DEFAULT
            ? { localName: info.symbol }
            : {};
        unusedExports.push({
          file,
          exportName: name,
          ...localName,
          ...position,
          ...verdict,
        });
      }
    }
    return { unusedExports, unusedTypes };
  }

  private exportVerdict(
    node: DependencyNode,
    name: string,
    symbol: string | undefined,
  ): Verdict {
    const key = `${node.file}\0${name}`;
    const stage = this.liveness.exportStage(node.file, name);
    const reviewReason =
      this.exportReasons.get(key) ??
      (stage === "test"
        ? ONLY_TESTS
        : stage === "review"
          ? NEEDED_BY_REVIEW
          : undefined);
    const isUsedInside =
      symbol !== undefined &&
      this.liveness.symbolStage(node.file, symbol) === "entry";
    return {
      ...this.verdict(
        reviewReason,
        this.imported.has(key) ? ONLY_UNUSED : undefined,
      ),
      action: isUsedInside ? "unexport" : "delete",
    };
  }

  private findImports(): CodeFindings["unusedImports"] {
    const found: CodeFindings["unusedImports"] = [];
    for (const [file, node] of this.graph.getNodes()) {
      if (
        this.liveness.fileStage(file) !== "entry" ||
        !this.graph.isReportable(file)
      ) {
        continue;
      }
      for (const [importPath, info] of node.importDetails) {
        for (const binding of info.bindings) {
          if (binding.isUsed || binding.local.startsWith("_")) continue;
          found.push({
            file,
            importPath,
            importName: binding.local,
            line: binding.line,
            column: binding.column,
            ...this.verdict(undefined),
          });
        }
      }
    }
    return found;
  }

  private findSymbols(): SymbolFindings {
    const result: SymbolFindings = {
      unusedFunctions: [],
      unusedVariables: [],
      unusedTypes: [],
    };

    for (const [file, node] of this.graph.getNodes()) {
      if (
        this.liveness.fileStage(file) !== "entry" ||
        !this.graph.isReportable(file) ||
        isComponentFile(file)
      ) {
        continue;
      }
      const exportedSymbols = new Set(
        Array.from(node.exports.values(), (info) => info.symbol),
      );
      const used = new Set(
        Array.from(node.uses.values()).flatMap((uses) =>
          uses.map(([symbol]) => symbol),
        ),
      );
      for (const symbol of node.symbols.values()) {
        if (
          symbol.isExported ||
          exportedSymbols.has(symbol.name) ||
          symbol.kind === "namespace"
        ) {
          continue;
        }
        const stage = this.liveness.symbolStage(file, symbol.name);
        if (stage === "entry") continue;
        const reviewReason =
          stage === "test"
            ? ONLY_TESTS
            : stage === "review"
              ? NEEDED_BY_REVIEW
              : undefined;
        this.addSymbol(
          result,
          file,
          symbol,
          this.verdict(
            reviewReason,
            used.has(symbol.name) ? ONLY_UNUSED : undefined,
          ),
        );
      }
      for (const symbol of node.unusedLocals) {
        this.addSymbol(result, file, symbol, this.verdict(undefined));
      }
    }
    return result;
  }

  private addSymbol(
    result: SymbolFindings,
    file: string,
    { name, kind, line, column }: ModuleSymbol,
    verdict: Verdict,
  ): void {
    const place = { file, line, column, ...verdict };
    if (TYPE_KINDS.has(kind)) {
      result.unusedTypes.push({
        typeName: name,
        typeKind: kind as "interface" | "type" | "enum",
        ...place,
      });
    } else if (kind === "function" || kind === "class") {
      result.unusedFunctions.push({ functionName: name, ...place });
    } else {
      result.unusedVariables.push({ variableName: name, ...place });
    }
  }

  private verdict(reviewReason?: string, note?: string): Verdict {
    if (reviewReason) return { confidence: "review", reason: reviewReason };
    return { confidence: "high", ...(note ? { reason: note } : {}) };
  }
}
