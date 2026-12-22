import * as path from "path";
import type { ScanResult } from "../types/index.js";

const HTML_ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const SCOPED_NAME = /^@[\w.-]*\/[\w./-]+$/;

export function stripControlCharacters(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f-\u009f]/g, "");
}

export function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (character) => HTML_ENTITIES[character],
  );
}

export function escapeCsv(value: unknown): string {
  const text = String(value ?? "");
  if (text === "") return "";
  const isFormula =
    /^[=+\-\t\r]/.test(text) ||
    (text.startsWith("@") && !SCOPED_NAME.test(text));
  return `"${(isFormula ? `'${text}` : text).replace(/"/g, '""')}"`;
}

export function escapeTsv(value: unknown): string {
  return String(value ?? "").replace(/[\t\r\n]+/g, " ");
}

export function escapeMarkdown(value: unknown): string {
  return String(value ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/[\\|`*_<>[\]]/g, "\\$&");
}

export function serializeForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export function withRelativePaths(result: ScanResult, cwd: string): ScanResult {
  const toRelative = (file: string): string =>
    path.isAbsolute(file)
      ? path.relative(cwd, file).split(path.sep).join("/")
      : file;

  return Object.fromEntries(
    Object.entries(result).map(([category, items]) => [
      category,
      (items as Array<Record<string, unknown>>).map((item) => ({
        ...item,
        ...(typeof item.file === "string"
          ? { file: toRelative(item.file) }
          : {}),
        ...(typeof item.assetPath === "string"
          ? { assetPath: toRelative(item.assetPath) }
          : {}),
      })),
    ]),
  ) as unknown as ScanResult;
}
