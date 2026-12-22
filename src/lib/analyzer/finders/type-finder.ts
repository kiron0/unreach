import type { UnusedType } from "../../../types/index.js";
import type { DependencyGraph } from "../../graph.js";

export function findUnusedTypes(
  graph: DependencyGraph,
  reachableFiles: Set<string>,
  usedTypes: Map<string, Set<string>>,
  reachableExports: Map<string, Set<string>>,
): UnusedType[] {
  const unused: UnusedType[] = [];

  for (const [file, node] of graph.getNodes()) {
    if (!reachableFiles.has(file) || node.isPartial) continue;
    for (const [typeName, info] of node.types) {
      if (
        usedTypes.get(file)?.has(typeName) ||
        (info.isExported &&
          (node.isEntryPoint || reachableExports.get(file)?.has(typeName))) ||
        node.variableReferences.has(typeName)
      ) {
        continue;
      }
      unused.push({
        file,
        typeName,
        typeKind: info.kind,
        line: info.line,
        column: info.column,
      });
    }
  }
  return unused;
}
