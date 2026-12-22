import * as fs from "fs";
import * as path from "path";
import { readJsonWithComments } from "../utils/json.js";

export interface PathAlias {
  prefix: string;
  suffix: string;
  isExact: boolean;
  targets: string[];
}

interface PathSettings {
  baseUrl?: string;
  paths?: Record<string, string[]>;
  pathsBase?: string;
}

const MAX_EXTENDS_DEPTH = 10;

function resolveExtended(specifier: string, directory: string): string | null {
  const withExtension = (file: string) =>
    [file, `${file}.json`, path.join(file, "tsconfig.json")].find(
      (candidate) => {
        try {
          return fs.statSync(candidate).isFile();
        } catch {
          return false;
        }
      },
    ) ?? null;

  if (specifier.startsWith(".") || path.isAbsolute(specifier)) {
    return withExtension(path.resolve(directory, specifier));
  }
  for (let current = directory; ; current = path.dirname(current)) {
    const found = withExtension(path.join(current, "node_modules", specifier));
    if (found) return found;
    if (path.dirname(current) === current) return null;
  }
}

function readSettings(configPath: string, depth = 0): PathSettings {
  const config = readJsonWithComments(configPath);
  if (!config || depth > MAX_EXTENDS_DEPTH) return {};
  const directory = path.dirname(configPath);

  const settings: PathSettings = {};
  for (const specifier of [config.extends ?? []].flat()) {
    if (typeof specifier !== "string") continue;
    const parent = resolveExtended(specifier, directory);
    if (parent) Object.assign(settings, readSettings(parent, depth + 1));
  }
  const options = config.compilerOptions ?? {};
  if (typeof options.baseUrl === "string") {
    settings.baseUrl = path.resolve(directory, options.baseUrl);
  }
  if (options.paths && typeof options.paths === "object") {
    settings.paths = options.paths;
    settings.pathsBase = settings.baseUrl ?? directory;
  }
  return settings;
}

export function readPathAliases(
  configPath: string,
  isReference = false,
): PathAlias[] {
  const { baseUrl, paths, pathsBase } = readSettings(configPath);
  const aliases: PathAlias[] = [];

  for (const [pattern, targets] of Object.entries(paths ?? {})) {
    if (!Array.isArray(targets)) continue;
    const [prefix, suffix] = pattern.split("*");
    aliases.push({
      prefix,
      suffix: suffix ?? "",
      isExact: suffix === undefined,
      targets: targets.map((target) => path.resolve(pathsBase!, target)),
    });
  }
  if (baseUrl) {
    aliases.push({
      prefix: "",
      suffix: "",
      isExact: false,
      targets: [path.join(baseUrl, "*")],
    });
  }
  if (aliases.length > 0 || isReference) return aliases;

  const directory = path.dirname(configPath);
  const references = readJsonWithComments(configPath)?.references ?? [];
  return [references].flat().flatMap((reference) => {
    if (typeof reference?.path !== "string") return [];
    const target = path.resolve(directory, reference.path);
    return target.endsWith(".json") && path.dirname(target) === directory
      ? readPathAliases(target, true)
      : [];
  });
}
