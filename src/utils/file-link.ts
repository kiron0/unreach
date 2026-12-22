import * as path from "path";
import { pathToFileURL } from "url";
import { stripControlCharacters } from "./sanitize.js";

export function createFileLink(
  filePath: string,
  line?: number,
  column?: number,
): string {
  const absolutePath = path.resolve(filePath);
  const position = `${line ? `:${line}` : ""}${line && column ? `:${column}` : ""}`;
  const relativePath = path.relative(process.cwd(), absolutePath);
  const displayPath =
    relativePath.length < absolutePath.length ? relativePath : absolutePath;
  const label = `${stripControlCharacters(displayPath)}${position}`;

  if (!process.stdout.isTTY || !supportsHyperlinks()) return label;
  const url = `${pathToFileURL(absolutePath).href}${position}`;
  return `\x1b]8;;${url}\x1b\\${label}\x1b]8;;\x1b\\`;
}

export function supportsHyperlinks(): boolean {
  return !!(
    process.env.TERM_PROGRAM === "vscode" ||
    process.env.VSCODE_INJECTION === "1" ||
    process.env.JETBRAINS_IDE === "1" ||
    process.env.TERM_PROGRAM === "Hyper" ||
    (process.env.TERM && process.env.TERM.includes("xterm"))
  );
}
