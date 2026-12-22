import type { UnusedFunction } from "../../../types/index.js";
import type { DependencyGraph } from "../../graph.js";

export function findUnusedFunctions(
  graph: DependencyGraph,
  reachableFunctions: Map<string, Set<string>>,
  reachableExports: Map<string, Set<string>>,
): UnusedFunction[] {
  const unused: UnusedFunction[] = [];

  for (const [file, node] of graph.getNodes()) {
    if (node.isPartial) continue;
    for (const [functionName, info] of node.functions) {
      if (
        info.isExported ||
        reachableFunctions.get(file)?.has(functionName) ||
        reachableExports.get(file)?.has(functionName) ||
        node.functionCalls.has(functionName) ||
        node.variableReferences.has(functionName) ||
        node.jsxElements.has(functionName)
      ) {
        continue;
      }
      unused.push({
        file,
        functionName,
        line: info.line,
        column: info.column,
      });
    }
  }
  return unused;
}
