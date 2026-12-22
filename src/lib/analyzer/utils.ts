import * as path from "path";
import type { DependencyNode } from "../../types/index.js";

export function extractPackageName(importPath: string): string | null {
  const parts = importPath.split("/");
  if (parts[0].startsWith("@")) {
    return parts.length >= 2 && parts[1] ? `${parts[0]}/${parts[1]}` : null;
  }
  return parts[0] || null;
}

export function resolveDirnamePath(
  pathStr: string,
  filePath: string,
): string | null {
  const relativePath = pathStr.match(/^__dirname\/+(.+)$/)?.[1];
  return relativePath
    ? path.resolve(path.dirname(filePath), relativePath)
    : null;
}

export function checkForDecorators(
  graph: { getNodes(): Map<string, DependencyNode> },
  reachableFiles: Set<string>,
): boolean {
  for (const [file, node] of graph.getNodes()) {
    if (node.hasDecorators && reachableFiles.has(file)) return true;
  }
  return false;
}
