import type { OutputFormat } from "../utils/export.js";

export type Confidence = "high" | "review";
export type Action = "delete" | "unexport";

export interface Verdict {
  confidence?: Confidence;
  reason?: string;
  action?: Action;
}
export interface UnusedPackage extends Verdict {
  name: string;
  version?: string;
}
export interface UnusedImport extends Verdict {
  file: string;
  importPath: string;
  importName?: string;
  line?: number;
  column?: number;
}
export interface UnusedExport extends Verdict {
  file: string;
  exportName: string;
  localName?: string;
  line?: number;
  column?: number;
}
export interface UnusedFunction extends Verdict {
  file: string;
  functionName: string;
  line?: number;
  column?: number;
}
export interface UnusedVariable extends Verdict {
  file: string;
  variableName: string;
  line?: number;
  column?: number;
}
export interface UnusedFile extends Verdict {
  file: string;
}
export interface UnusedConfig extends Verdict {
  file: string;
  configKey: string;
  line?: number;
}
export interface UnusedScript extends Verdict {
  scriptName: string;
}
export interface UnusedType extends Verdict {
  file: string;
  typeName: string;
  typeKind: "interface" | "type" | "enum";
  line?: number;
  column?: number;
}
export interface UnusedCSSClass extends Verdict {
  file: string;
  className: string;
  line?: number;
}
export interface UnusedAsset extends Verdict {
  file: string;
  assetPath: string;
  assetType: "image" | "font" | "other";
  line?: number;
  column?: number;
}
export interface ScanResult {
  unusedPackages: UnusedPackage[];
  unusedImports: UnusedImport[];
  unusedExports: UnusedExport[];
  unusedFunctions: UnusedFunction[];
  unusedVariables: UnusedVariable[];
  unusedFiles: UnusedFile[];
  unusedConfigs: UnusedConfig[];
  unusedScripts: UnusedScript[];
  unusedTypes: UnusedType[];
  unusedCSSClasses: UnusedCSSClass[];
  unusedAssets: UnusedAsset[];
}

export interface ScanOptions {
  entry?: string | string[];
  fix?: boolean;
  export?: OutputFormat | OutputFormat[];
  exportPath?: string;
  cwd?: string;
  quiet?: boolean;
  noProgress?: boolean;
  history?: boolean;
  noIncremental?: boolean;
  visualize?: boolean;
  benchmark?: boolean;
  verbose?: boolean;
  debug?: boolean;
  groupBy?: "type" | "file";
  interactive?: boolean;
  watch?: boolean;
  noConfig?: boolean;
  stats?: boolean;
  watchRateLimit?: number;
}

export type SymbolKind =
  | "function"
  | "class"
  | "variable"
  | "interface"
  | "type"
  | "enum"
  | "namespace";

export interface ModuleSymbol {
  name: string;
  kind: SymbolKind;
  isExported: boolean;
  line?: number;
  column?: number;
}
export interface ImportBinding {
  local: string;
  imported: string;
  isUsed: boolean;
  line?: number;
  column?: number;
}
export interface ImportInfo {
  path: string;
  isTypeOnly: boolean;
  bindings: ImportBinding[];
  dynamicNames: string[];
  line?: number;
  column?: number;
}
export interface ExportInfo {
  name: string;
  type: "named" | "default" | "namespace";
  symbol?: string;
  isPublic?: boolean;
  line?: number;
  column?: number;
}
export interface ReExportInfo {
  sourceFile: string;
  exportedName: string;
}
export type SymbolUse = [symbol: string, member: string];

export interface DependencyNode {
  file: string;
  imports: string[];
  importDetails: Map<string, ImportInfo>;
  importPatterns: string[];
  exports: Map<string, ExportInfo>;
  reExports: Map<string, ReExportInfo>;
  starReExports: string[];
  symbols: Map<string, ModuleSymbol>;
  uses: Map<string, SymbolUse[]>;
  unusedLocals: ModuleSymbol[];
  strings: Set<string>;
  hasDecorators: boolean;
  hasSideEffects: boolean;
  hasShebang: boolean;
  hasOpaqueImport: boolean;
  isPartial: boolean;
  isEntryPoint: boolean;
}
