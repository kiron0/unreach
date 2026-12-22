import * as fs from "fs";
import * as path from "path";
import { readJson } from "../../utils/json.js";

const MAX_FILE_BYTES = 512 * 1024;
const MAX_TOTAL_BYTES = 12 * 1024 * 1024;
const BUILD_TOOLS =
  /^(?:@types\/|typescript$|eslint|prettier|vite$|vitest|webpack|rollup|esbuild|next$|react-dom$|@babel\/|@swc\/)/;

export function findInstalledPackage(cwd: string, name: string): string | null {
  for (let current = cwd; ; current = path.dirname(current)) {
    const candidate = path.join(current, "node_modules", name);
    if (fs.existsSync(path.join(candidate, "package.json"))) return candidate;
    if (path.dirname(current) === current) return null;
  }
}

export function readManifest(
  cwd: string,
  name: string,
): Record<string, any> | null {
  const directory = findInstalledPackage(cwd, name);
  return directory === null
    ? null
    : readJson(path.join(directory, "package.json"));
}

export function* readInstalledCode(
  cwd: string,
  names: Iterable<string>,
): Generator<string> {
  let total = 0;
  for (const name of names) {
    if (BUILD_TOOLS.test(name)) continue;
    const directory = findInstalledPackage(cwd, name);
    if (!directory) continue;
    const manifest = readJson(path.join(directory, "package.json"));
    const entries = new Set(
      [manifest?.main ?? "index.js", manifest?.module, manifest?.style].filter(
        (entry): entry is string => typeof entry === "string",
      ),
    );
    for (const entry of entries) {
      const file = path.resolve(directory, entry);
      if (!file.startsWith(directory + path.sep)) continue;
      try {
        const { size } = fs.statSync(file);
        if (size > MAX_FILE_BYTES || total + size > MAX_TOTAL_BYTES) continue;
        total += size;
        yield fs.readFileSync(file, "utf-8");
      } catch {}
    }
  }
}
