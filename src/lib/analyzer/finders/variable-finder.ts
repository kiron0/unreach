import type { UnusedVariable } from "../../../types/index.js";
import { isComponentFile } from "../../file-kinds.js";
import type { DependencyGraph } from "../../graph.js";

export function findUnusedVariables(
  graph: DependencyGraph,
  reachableFiles: Set<string>,
  reachableVariables: Map<string, Set<string>>,
): UnusedVariable[] {
  const unused: UnusedVariable[] = [];

  for (const [file, node] of graph.getNodes()) {
    if (!reachableFiles.has(file) || node.isPartial || isComponentFile(file)) {
      continue;
    }
    for (const [variableName, info] of node.variables) {
      if (
        info.isExported ||
        reachableVariables.get(file)?.has(variableName) ||
        node.variableReferences.has(variableName)
      ) {
        continue;
      }
      unused.push({
        file,
        variableName,
        line: info.line,
        column: info.column,
      });
    }
  }
  return unused;
}
