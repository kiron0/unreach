import * as fs from "fs";
import * as path from "path";
import type { UnusedConfig } from "../../../types/index.js";
import { readJson, readJsonWithComments } from "../../../utils/json.js";
import type { DependencyGraph } from "../../graph.js";
import { checkForDecorators } from "../utils.js";

const KNOWN_FIELDS = new Set([
  "name",
  "version",
  "type",
  "main",
  "module",
  "browser",
  "types",
  "typings",
  "typesVersions",
  "exports",
  "imports",
  "bin",
  "man",
  "directories",
  "sideEffects",
  "scripts",
  "config",
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "peerDependenciesMeta",
  "optionalDependencies",
  "bundleDependencies",
  "bundledDependencies",
  "dependenciesMeta",
  "devEngines",
  "packageManager",
  "private",
  "publishConfig",
  "preferGlobal",
  "overrides",
  "resolutions",
  "trustedDependencies",
  "patchedDependencies",
  "catalog",
  "catalogs",
  "contributors",
  "maintainers",
  "browserslist",
  "pnpm",
  "volta",
  "unpkg",
  "jsdelivr",
  "react-native",
  "source",
  "style",
  "gypfile",
  "$schema",
]);
const OPTIONAL_VALUE_FIELDS = new Set([
  "description",
  "keywords",
  "author",
  "license",
  "repository",
  "homepage",
  "bugs",
  "funding",
  "files",
  "engines",
  "os",
  "cpu",
  "libc",
  "workspaces",
]);
const TOOL_FIELDS: Record<string, string> = {
  babel: "@babel/core",
  eslintConfig: "eslint",
  eslintIgnore: "eslint",
  "simple-git-hooks": "simple-git-hooks",
  release: "semantic-release",
  nodemonConfig: "nodemon",
  build: "electron-builder",
  commitlint: "@commitlint/cli",
};

function isEmpty(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.trim() === "";
  if (typeof value === "object") return Object.keys(value).length === 0;
  return false;
}

function findUnusedPackageFields(
  filePath: string,
  packageJson: Record<string, any>,
): UnusedConfig[] {
  const declared = Object.keys({
    ...packageJson.dependencies,
    ...packageJson.devDependencies,
    ...packageJson.peerDependencies,
  });

  return Object.keys(packageJson)
    .filter((field) => {
      if (KNOWN_FIELDS.has(field)) return false;
      if (OPTIONAL_VALUE_FIELDS.has(field)) return isEmpty(packageJson[field]);
      const tool = TOOL_FIELDS[field] ?? field;
      return !declared.some(
        (name) => name === tool || name.split("/").includes(tool),
      );
    })
    .map((configKey) => ({ file: filePath, configKey }));
}

function findUnusedCompilerOptions(
  filePath: string,
  tsconfig: Record<string, any>,
  graph: DependencyGraph,
  reachableFiles: Set<string>,
): UnusedConfig[] {
  const unused: string[] = [];
  const options: Record<string, unknown> = tsconfig.compilerOptions ?? {};

  for (const option of ["baseUrl", "paths", "types", "typeRoots"]) {
    const isDeliberateEmptyList = option === "types" || option === "typeRoots";
    if (
      option in options &&
      isEmpty(options[option]) &&
      !isDeliberateEmptyList
    ) {
      unused.push(`compilerOptions.${option}`);
    }
  }
  for (const option of ["experimentalDecorators", "emitDecoratorMetadata"]) {
    if (
      options[option] === true &&
      !checkForDecorators(graph, reachableFiles)
    ) {
      unused.push(`compilerOptions.${option}`);
    }
  }
  const include = [tsconfig.include ?? []].flat();
  if (include.length === 1 && include[0] === "**/*") unused.push("include");
  const exclude = [tsconfig.exclude ?? []].flat();
  if (
    exclude.length === 1 &&
    exclude[0] === "node_modules" &&
    !options.outDir
  ) {
    unused.push("exclude");
  }
  return unused.map((configKey) => ({ file: filePath, configKey }));
}

export function findUnusedConfigs(
  cwd: string,
  graph: DependencyGraph,
  reachableFiles: Set<string>,
  usedPackages: Set<string>,
): UnusedConfig[] {
  const unused: UnusedConfig[] = [];

  const packageJsonPath = path.join(cwd, "package.json");
  const packageJson = readJson(packageJsonPath);
  if (packageJson) {
    unused.push(...findUnusedPackageFields(packageJsonPath, packageJson));
  }

  const tsconfigPath = path.join(cwd, "tsconfig.json");
  const tsconfig = readJsonWithComments(tsconfigPath);
  if (tsconfig) {
    unused.push(
      ...findUnusedCompilerOptions(
        tsconfigPath,
        tsconfig,
        graph,
        reachableFiles,
      ),
    );
  }

  for (const [name, tool] of [
    ["prettier.config.js", "prettier"],
    ["eslint.config.js", "eslint"],
    ["jest.config.js", "jest"],
    ["vitest.config.ts", "vitest"],
  ]) {
    const configPath = path.join(cwd, name);
    if (fs.existsSync(configPath) && !usedPackages.has(tool)) {
      unused.push({ file: configPath, configKey: "file" });
    }
  }
  return unused;
}
