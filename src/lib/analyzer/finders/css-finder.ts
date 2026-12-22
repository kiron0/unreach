import * as path from "path";
import type { DependencyNode, UnusedCSSClass } from "../../../types/index.js";
import { readJson } from "../../../utils/json.js";
import { MARKUP_EXTENSIONS } from "../../file-kinds.js";
import type { DependencyGraph } from "../../graph.js";
import { readInstalledCode } from "../installed-packages.js";

const THEME_CLASSES = new Set(["dark", "light"]);
const VITEPRESS_FILE = /[\\/]\.vitepress[\\/]/;
const CLASS_TOKEN = /-?[_a-zA-Z][\w-]*/g;

function toCamelCase(className: string): string {
  return className.replace(/[-_]+(\w)/g, (_match, letter: string) =>
    letter.toUpperCase(),
  );
}

export function findUnusedCSSClasses(
  graph: DependencyGraph,
  nodes: Iterable<DependencyNode>,
  usedPackages: Set<string>,
): UnusedCSSClass[] {
  const styleSheets = graph.getStyleSheets();
  if (styleSheets.size === 0) return [];

  const used = new Set<string>();
  const prefixes = new Set<string>();
  let hasComputedAccess = false;
  for (const node of nodes) {
    for (const token of node.strings) {
      if (token === "*") hasComputedAccess = true;
      else if (token.endsWith("*")) prefixes.add(token.slice(0, -1));
      else for (const [name] of token.matchAll(CLASS_TOKEN)) used.add(name);
    }
  }
  for (const sheet of styleSheets.values()) {
    for (const name of sheet.applied) used.add(name);
  }
  for (const file of graph.files.withExtensions(MARKUP_EXTENSIONS)) {
    for (const [name] of graph.readText(file).matchAll(CLASS_TOKEN)) {
      used.add(name);
    }
  }

  const prefixList = [...prefixes].filter((prefix) => prefix.length > 1);
  const suspects: UnusedCSSClass[] = [];
  for (const [file, { classes }] of styleSheets) {
    if (VITEPRESS_FILE.test(file)) continue;
    const isModule = /\.module\.\w+$/.test(file);
    if (isModule && hasComputedAccess) continue;
    for (const [className, line] of classes) {
      if (
        used.has(className) ||
        THEME_CLASSES.has(className) ||
        (isModule && used.has(toCamelCase(className))) ||
        prefixList.some((prefix) => className.startsWith(prefix))
      ) {
        continue;
      }
      suspects.push({ file, className, line, confidence: "high" });
    }
  }
  if (suspects.length === 0) return [];

  const wanted = new Set(suspects.map(({ className }) => className));
  const fromPackages = new Set<string>();
  const isInstalled = readJson(path.join(graph.files.root, "package.json"));
  if (isInstalled) {
    for (const code of readInstalledCode(graph.files.root, usedPackages)) {
      for (const [name] of code.matchAll(CLASS_TOKEN)) {
        if (wanted.has(name)) fromPackages.add(name);
      }
      if (fromPackages.size === wanted.size) break;
    }
  }
  return suspects.filter(({ className }) => !fromPackages.has(className));
}
