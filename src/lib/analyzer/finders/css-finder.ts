import type { UnusedCSSClass } from "../../../types/index.js";
import type { DependencyGraph } from "../../graph.js";

const THEME_CLASSES = new Set(["dark", "light"]);
const VITEPRESS_FILE = /[\\/]\.vitepress[\\/]/;

function toCamelCase(className: string): string {
  return className.replace(/[-_]+(\w)/g, (_match, letter: string) =>
    letter.toUpperCase(),
  );
}

export function findUnusedCSSClasses(
  graph: DependencyGraph,
  usedCSSClasses: Set<string>,
): UnusedCSSClass[] {
  const styleSheets = graph.getStyleSheets();
  const used = new Set([...usedCSSClasses, ...graph.getMarkupUsage().tokens]);
  for (const sheet of styleSheets.values()) {
    for (const name of sheet.applied) used.add(name);
  }
  const prefixes = Array.from(used)
    .filter((name) => name.length > 1 && name.endsWith("*"))
    .map((name) => name.slice(0, -1));
  const hasComputedAccess = used.has("*");

  const unused: UnusedCSSClass[] = [];
  for (const [file, { classes }] of styleSheets) {
    if (VITEPRESS_FILE.test(file)) continue;
    const isModule = /\.module\.\w+$/.test(file);
    if (isModule && hasComputedAccess) continue;
    for (const [className, line] of classes) {
      if (
        used.has(className) ||
        THEME_CLASSES.has(className) ||
        (isModule && used.has(toCamelCase(className))) ||
        prefixes.some((prefix) => className.startsWith(prefix))
      ) {
        continue;
      }
      unused.push({ file, className, line });
    }
  }
  return unused;
}
