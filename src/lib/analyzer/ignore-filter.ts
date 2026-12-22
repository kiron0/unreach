import type { ScanResult } from "../../types/index.js";
import type { UnreachConfig } from "../config.js";
import { ConfigLoader } from "../config.js";

export function applyIgnores(
  result: ScanResult,
  config: UnreachConfig | null,
  configLoader: ConfigLoader,
): ScanResult {
  const ignore = config?.ignore;
  if (!ignore) return result;

  const keep = <T extends object>(
    items: T[],
    patterns: string[] | undefined,
    namesOf: (item: T) => string | string[],
    matchesFile = false,
  ): T[] =>
    items.filter((item) => {
      const file = (item as { file?: string }).file;
      if (file && configLoader.shouldExcludeFile(file, ignore.files ?? [])) {
        return false;
      }
      if (!patterns?.length) return true;
      if (
        [namesOf(item)]
          .flat()
          .some((name) => configLoader.matchesIgnorePattern(name, patterns))
      ) {
        return false;
      }
      return !(
        matchesFile &&
        file &&
        configLoader.shouldExcludeFile(file, patterns)
      );
    });

  return {
    unusedPackages: keep(
      result.unusedPackages,
      ignore.packages,
      (item) => item.name,
    ),
    unusedImports: keep(
      result.unusedImports,
      ignore.imports,
      (item) => item.importPath,
    ),
    unusedExports: keep(
      result.unusedExports,
      ignore.exports,
      (item) => [item.exportName, item.localName ?? item.exportName],
      true,
    ),
    unusedFunctions: keep(
      result.unusedFunctions,
      ignore.functions,
      (item) => item.functionName,
    ),
    unusedVariables: keep(
      result.unusedVariables,
      ignore.variables,
      (item) => item.variableName,
    ),
    unusedFiles: keep(result.unusedFiles, undefined, (item) => item.file),
    unusedConfigs: result.unusedConfigs,
    unusedScripts: result.unusedScripts,
    unusedTypes: keep(
      result.unusedTypes,
      ignore.types,
      (item) => item.typeName,
    ),
    unusedCSSClasses: keep(
      result.unusedCSSClasses,
      ignore.cssClasses,
      (item) => item.className,
    ),
    unusedAssets: keep(
      result.unusedAssets,
      ignore.assets,
      (item) => item.assetPath,
    ).filter(
      (item) =>
        !configLoader.shouldExcludeFile(item.assetPath, ignore.assets ?? []),
    ),
  };
}
