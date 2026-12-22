import * as path from "path";
import type { UnusedAsset } from "../../../types/index.js";
import {
  extensionOf,
  FONT_EXTENSIONS,
  IMAGE_EXTENSIONS,
} from "../../file-kinds.js";
import type { DependencyGraph } from "../../graph.js";

function assetTypeOf(filePath: string): UnusedAsset["assetType"] {
  const extension = extensionOf(filePath);
  if (IMAGE_EXTENSIONS.includes(extension)) return "image";
  if (FONT_EXTENSIONS.includes(extension)) return "font";
  return "other";
}

export function findUnusedAssets(
  graph: DependencyGraph,
  usedAssets: Set<string>,
): UnusedAsset[] {
  const used = new Set([...usedAssets, ...graph.getMarkupUsage().assets]);
  for (const sheet of graph.getStyleSheets().values()) {
    for (const asset of sheet.assets) used.add(asset);
  }

  return graph
    .getAssetFiles()
    .filter((file) => !used.has(path.basename(file)))
    .map((file) => ({
      file,
      assetPath: file,
      assetType: assetTypeOf(file),
    }));
}
