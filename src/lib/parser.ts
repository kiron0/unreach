import * as fs from "fs";
import { parseSync } from "oxc-parser";
import type { DependencyNode } from "../types/index.js";
import {
  splitComponentSource,
  templateIdentifiers,
} from "./component-source.js";
import { extensionOf, isComponentFile } from "./file-kinds.js";
import { EVERYTHING, ModuleReader } from "./module-reader.js";

export interface ParseOutcome {
  node: DependencyNode | null;
  error?: string;
}

const LANGUAGES: Record<string, "js" | "jsx" | "ts" | "tsx" | "dts"> = {
  ".ts": "ts",
  ".mts": "ts",
  ".cts": "ts",
  ".tsx": "tsx",
};
const IMPORT_PATH =
  /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["']([^"'\n]+)["']/g;

export function createNode(filePath: string): DependencyNode {
  return {
    file: filePath,
    imports: [],
    importDetails: new Map(),
    importPatterns: [],
    exports: new Map(),
    reExports: new Map(),
    starReExports: [],
    symbols: new Map(),
    uses: new Map(),
    unusedLocals: [],
    strings: new Set(),
    hasDecorators: false,
    hasSideEffects: false,
    hasShebang: false,
    hasOpaqueImport: false,
    isPartial: false,
    isEntryPoint: false,
  };
}

function readImportsOnly(filePath: string, source: string): DependencyNode {
  const node = createNode(filePath);
  node.isPartial = true;
  for (const [, importPath] of source.matchAll(IMPORT_PATH)) {
    if (node.importDetails.has(importPath)) continue;
    node.imports.push(importPath);
    node.importDetails.set(importPath, {
      path: importPath,
      isTypeOnly: false,
      bindings: [],
      dynamicNames: [EVERYTHING],
    });
  }
  return node;
}

export function parseSource(filePath: string, content: string): ParseOutcome {
  const isComponent = isComponentFile(filePath);
  const { script, template } = isComponent
    ? splitComponentSource(filePath, content)
    : { script: content, template: "" };

  const language = isComponent
    ? /<script[^>]*\blang=["'](?:tsx|jsx)["']/.test(content)
      ? "tsx"
      : "ts"
    : filePath.endsWith(".d.ts")
      ? "dts"
      : (LANGUAGES[extensionOf(filePath)] ?? "jsx");
  const result = parseSync(filePath, script, {
    lang: language,
    astType: "ts",
    preserveParens: false,
  });

  const { program, comments, errors } = result;
  if (errors.length > 0 && program.body.length === 0) {
    return {
      node: readImportsOnly(filePath, script),
      error: errors[0].message,
    };
  }

  const node = createNode(filePath);
  const reader = new ModuleReader(node, script, comments);
  reader.read(program);

  if (isComponent) {
    node.exports.set("default", { name: "default", type: "default" });
    reader.markUsedByTemplate(templateIdentifiers(template));
    for (const token of template.split(/[\s"'`={}()<>,:;[\]]+/)) {
      if (token && token.length <= 160) node.strings.add(token);
    }
  }
  return { node };
}

export function parseFile(
  filePath: string,
  maxFileSize: number = 10 * 1024 * 1024,
): ParseOutcome {
  let content: string;
  try {
    const { size } = fs.statSync(filePath);
    if (size > maxFileSize) {
      const toMegabytes = (bytes: number) => (bytes / 1024 / 1024).toFixed(2);
      return {
        node: null,
        error: `Skipped, because it is ${toMegabytes(size)} MB and the limit is ${toMegabytes(maxFileSize)} MB`,
      };
    }
    content = fs.readFileSync(filePath, "utf-8");
  } catch (error) {
    return {
      node: null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
  try {
    return parseSource(filePath, content);
  } catch (error) {
    return {
      node: readImportsOnly(filePath, content),
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
