import { readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

let cachedVersion: string | null = null;

export function getPackageVersion(): string {
  if (cachedVersion) return cachedVersion;
  for (const relativePath of ["../package.json", "../../package.json"]) {
    try {
      const pkg = JSON.parse(
        readFileSync(join(__dirname, relativePath), "utf-8"),
      );
      if (pkg.name === "unreach" && pkg.version) {
        cachedVersion = String(pkg.version);
        return cachedVersion;
      }
    } catch {}
  }
  cachedVersion = "0.0.0";
  return cachedVersion;
}
