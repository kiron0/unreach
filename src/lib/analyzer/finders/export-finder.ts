import type { UnusedExport } from "../../../types/index.js";
import { isComponentFile } from "../../file-kinds.js";
import type { DependencyGraph } from "../../graph.js";

const CONFIG_FILE = /(?:^|[\\/.])config\.[cm]?[jt]s$/i;

export function findUnusedExports(
  graph: DependencyGraph,
  reachableExports: Map<string, Set<string>>,
): UnusedExport[] {
  const unused: UnusedExport[] = [];

  for (const [file, node] of graph.getNodes()) {
    if (
      node.isEntryPoint ||
      node.isPartial ||
      isComponentFile(file) ||
      CONFIG_FILE.test(file)
    ) {
      continue;
    }
    const reachable = reachableExports.get(file);
    for (const [name, info] of node.exports) {
      const isType = node.types.has(info.localName ?? name);
      if (name === "*" || isType || reachable?.has(name)) continue;
      unused.push({
        file,
        exportName: name,
        ...(info.localName && info.localName !== name
          ? { localName: info.localName }
          : {}),
        line: info.line,
        column: info.column,
      });
    }
  }
  return unused;
}
