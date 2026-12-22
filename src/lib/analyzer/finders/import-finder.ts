import type { UnusedImport } from "../../../types/index.js";
import type { DependencyGraph } from "../../graph.js";

export function findUnusedImports(
  graph: DependencyGraph,
  reachableFiles: Set<string>,
  _usedImports: Map<string, Set<string>>,
  _importedSymbols: Map<string, Set<string>>,
): UnusedImport[] {
  const unused: UnusedImport[] = [];

  for (const [file, node] of graph.getNodes()) {
    if (node.isPartial || !reachableFiles.has(file)) continue;
    for (const [importPath, info] of node.importDetails) {
      for (const binding of info.bindings ?? []) {
        if (
          node.variableReferences.has(binding.local) ||
          node.jsxElements.has(binding.local)
        ) {
          continue;
        }
        unused.push({
          file,
          importPath,
          importName: binding.local,
          line: binding.line,
          column: binding.column,
        });
      }
    }
  }
  return unused;
}
