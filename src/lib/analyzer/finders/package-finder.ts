import * as path from "path";
import type { UnusedPackage } from "../../../types/index.js";
import { readJson } from "../../../utils/json.js";

function typedPackageName(name: string): string {
  const target = name.slice("@types/".length);
  return target.includes("__") ? `@${target.replace("__", "/")}` : target;
}

export function findUnusedPackages(
  cwd: string,
  usedPackages: Set<string>,
  reasonToCheck: (name: string) => string | null = () => null,
): UnusedPackage[] {
  const packageJson = readJson(path.join(cwd, "package.json"));
  const dependencies: Record<string, string> = {
    ...packageJson?.dependencies,
    ...packageJson?.devDependencies,
    ...packageJson?.peerDependencies,
  };
  const hasTypeScript =
    usedPackages.has("typescript") || "typescript" in dependencies;

  return Object.entries(dependencies)
    .filter(([name]) => {
      if (usedPackages.has(name)) return false;
      if (!name.startsWith("@types/")) return true;
      return !hasTypeScript && !usedPackages.has(typedPackageName(name));
    })
    .map(([name, version]) => {
      const reason = reasonToCheck(name);
      return reason
        ? { name, version, confidence: "review", reason }
        : { name, version, confidence: "high" };
    });
}
