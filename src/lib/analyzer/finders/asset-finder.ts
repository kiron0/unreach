import * as path from "path";
import type { DependencyNode, UnusedAsset } from "../../../types/index.js";
import {
  extensionOf,
  FONT_EXTENSIONS,
  IMAGE_EXTENSIONS,
  isAssetFile,
  MARKUP_EXTENSIONS,
} from "../../file-kinds.js";
import type { DependencyGraph } from "../../graph.js";

function assetTypeOf(filePath: string): UnusedAsset["assetType"] {
  const extension = extensionOf(filePath);
  if (IMAGE_EXTENSIONS.includes(extension)) return "image";
  if (FONT_EXTENSIONS.includes(extension)) return "font";
  return "other";
}

function fileNameIn(token: string): string {
  return path.basename(token.split(/[?#]/)[0]);
}

export function findUnusedAssets(
  graph: DependencyGraph,
  nodes: Iterable<DependencyNode>,
): UnusedAsset[] {
  const assets = graph.getAssetFiles();
  if (assets.length === 0) return [];

  const used = new Set<string>();
  const folders = new Set<string>();
  const read = (token: string) => {
    if (isAssetFile(token)) used.add(fileNameIn(token));
    else if (token.endsWith("*") && token.includes("/")) {
      folders.add(path.basename(path.dirname(token)));
    }
  };
  for (const node of nodes) {
    node.strings.forEach(read);
    node.imports.forEach(read);
    node.importPatterns.forEach((pattern) =>
      folders.add(path.basename(path.dirname(pattern))),
    );
  }
  for (const sheet of graph.getStyleSheets().values()) {
    for (const asset of sheet.assets) used.add(asset);
  }
  for (const file of graph.files.withExtensions([
    ...MARKUP_EXTENSIONS,
    ".json",
    ".webmanifest",
    ".yml",
    ".yaml",
    ".xml",
  ])) {
    for (const token of graph.readText(file).split(/[\s"'`={}()<>,;[\]]+/)) {
      read(token);
    }
  }

  return assets
    .filter(
      (file) =>
        !used.has(path.basename(file)) &&
        !folders.has(path.basename(path.dirname(file))),
    )
    .map((file) => ({
      file,
      assetPath: file,
      assetType: assetTypeOf(file),
      confidence: "high" as const,
    }));
}
