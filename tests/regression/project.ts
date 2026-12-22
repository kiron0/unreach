import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { ReachabilityAnalyzer } from "../../src/lib/analyzer/index.js";
import { ConfigLoader, type UnreachConfig } from "../../src/lib/config.js";
import { EntryPointDetector } from "../../src/lib/entry-points.js";
import { DependencyGraph } from "../../src/lib/graph.js";
import type { ScanResult } from "../../src/types/index.js";
import { withRelativePaths } from "../../src/utils/sanitize.js";

export type ProjectFiles = Record<string, string | object>;

export function createProject(files: ProjectFiles): string {
  const directory = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "unreach-regression-")),
  );
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(directory, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      typeof content === "string" ? content : JSON.stringify(content),
    );
  }
  return directory;
}

export async function scan(
  directory: string,
  config: UnreachConfig = {},
  incremental = false,
): Promise<ScanResult> {
  const merged = new ConfigLoader(directory).mergeWithDefaults(config);
  const entries = await new EntryPointDetector(directory).detectEntryPoints(
    config.entryPoints,
  );
  const graph = new DependencyGraph(directory, merged);
  await graph.build(entries, false, incremental);
  const result = new ReachabilityAnalyzer(graph, directory, merged).analyze();
  return withRelativePaths(result, directory);
}

export function namesIn(result: ScanResult) {
  return {
    packages: result.unusedPackages.map((item) => item.name),
    imports: result.unusedImports.map((item) => item.importName),
    exports: result.unusedExports.map((item) => item.exportName),
    functions: result.unusedFunctions.map((item) => item.functionName),
    variables: result.unusedVariables.map((item) => item.variableName),
    files: result.unusedFiles.map((item) => item.file),
    configs: result.unusedConfigs.map((item) => item.configKey),
    scripts: result.unusedScripts.map((item) => item.scriptName),
    types: result.unusedTypes.map((item) => item.typeName),
    classes: result.unusedCSSClasses.map((item) => item.className),
    assets: result.unusedAssets.map((item) => item.assetPath),
  };
}
