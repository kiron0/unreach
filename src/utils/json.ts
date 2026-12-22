import * as fs from "fs";

const STRING_OR_COMMENT = /"(?:[^"\\]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g;
const STRING_OR_TRAILING_COMMA = /"(?:[^"\\]|\\.)*"|,(?=\s*[}\]])/g;

function keepStrings(match: string): string {
  return match.startsWith('"') ? match : "";
}

function toObject(text: string): Record<string, any> | null {
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function readText(filePath: string): string | null {
  try {
    return fs.readFileSync(filePath, "utf-8").replace(/^\uFEFF/, "");
  } catch {
    return null;
  }
}

export function readJson(filePath: string): Record<string, any> | null {
  const text = readText(filePath);
  return text === null ? null : toObject(text);
}

export function readJsonWithComments(
  filePath: string,
): Record<string, any> | null {
  const text = readText(filePath);
  if (text === null) return null;
  return (
    toObject(text) ??
    toObject(
      text
        .replace(STRING_OR_COMMENT, keepStrings)
        .replace(STRING_OR_TRAILING_COMMA, keepStrings),
    )
  );
}
