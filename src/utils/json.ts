import * as fs from "fs";
import ts from "typescript";

export function readJson(filePath: string): Record<string, any> | null {
  try {
    const content = fs.readFileSync(filePath, "utf-8").replace(/^\uFEFF/, "");
    const parsed = JSON.parse(content);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export function readJsonWithComments(
  filePath: string,
): Record<string, any> | null {
  try {
    const content = fs.readFileSync(filePath, "utf-8");
    const { config } = ts.parseConfigFileTextToJson(filePath, content);
    return config && typeof config === "object" ? config : null;
  } catch {
    return null;
  }
}
