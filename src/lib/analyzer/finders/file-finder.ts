import type { UnusedFile } from "../../../types/index.js";
import type { DependencyGraph } from "../../graph.js";

export function findUnusedFiles(
  graph: DependencyGraph,
  reachableFiles: Set<string>,
): UnusedFile[] {
  return graph
    .getAllFiles()
    .filter((file) => !reachableFiles.has(file))
    .map((file) => ({ file }));
}
