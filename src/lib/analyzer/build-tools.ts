import fg from "fast-glob";
import * as fs from "fs";
import * as path from "path";
import { escapeRegExp } from "../../utils/glob.js";
import { readJson } from "../../utils/json.js";

const TOOL_CONFIG_PATTERNS = [
  "*.config.{js,ts,mjs,cjs,mts,cts,json}",
  ".*rc",
  ".*rc.{js,ts,mjs,cjs,json,yaml,yml}",
  "{tsconfig,jsconfig}*.json",
  "{nx,turbo,lerna,biome,components,angular,app,nest-cli}.json",
  "wrangler.{toml,json,jsonc}",
  ".{vitepress,storybook}/*.{js,ts,mjs,cjs,mts,cts}",
  ".husky/*",
  ".github/workflows/*.{yml,yaml}",
];
const METADATA_FIELDS = new Set([
  "name",
  "version",
  "description",
  "keywords",
  "author",
  "contributors",
  "repository",
  "homepage",
  "bugs",
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "peerDependenciesMeta",
  "optionalDependencies",
]);
const PLUGIN_NAME =
  /(?:^|\/)(eslint|babel|prettier|stylelint|postcss|commitlint|rollup|vite|semantic-release|remark|rehype|tailwindcss)-(?:plugin|config|preset|parser)(?:-(.+))?$/;
const CONFIG_NAMES: Record<string, string> = { tailwindcss: "tailwind" };
const TOOL_COMPANIONS: Array<[RegExp, string]> = [
  [/^@vitest\//, "vitest"],
  [/^(?:react-dom|@next\/)/, "next"],
  [/^(?:ts-jest|babel-jest|jest-environment-)/, "jest"],
];

export function mentions(text: string, name: string): boolean {
  return new RegExp(`(?<![\\w@/.-])${escapeRegExp(name)}(?![\\w-])`).test(text);
}

function readConfigTexts(cwd: string): string {
  const files = fg.sync(TOOL_CONFIG_PATTERNS, {
    cwd,
    absolute: true,
    dot: true,
    suppressErrors: true,
    ignore: ["package-lock.json"],
  });
  return files
    .map((file) => {
      try {
        return `${path.basename(file)}\n${fs.readFileSync(file, "utf-8")}`;
      } catch {
        return "";
      }
    })
    .join("\n");
}

function hasToolConfig(configText: string, tool: string): boolean {
  return new RegExp(
    `(?:^|\\n)\\.?${escapeRegExp(tool)}(?:\\.config\\.|rc)`,
  ).test(configText);
}

function addInstalledRelations(
  cwd: string,
  declared: string[],
  scriptText: string,
  usedPackages: Set<string>,
): void {
  const manifests = new Map(
    declared.map((name) => [
      name,
      readJson(path.join(cwd, "node_modules", name, "package.json")),
    ]),
  );

  for (const [name, manifest] of manifests) {
    const binaries =
      manifest?.bin && typeof manifest.bin === "object"
        ? Object.keys(manifest.bin)
        : [];
    if (binaries.some((binary) => mentions(scriptText, binary))) {
      usedPackages.add(name);
    }
  }

  const queue = declared.filter((name) => usedPackages.has(name));
  while (queue.length > 0) {
    const peers = manifests.get(queue.pop()!)?.peerDependencies ?? {};
    for (const peer of Object.keys(peers)) {
      if (manifests.has(peer) && !usedPackages.has(peer)) {
        usedPackages.add(peer);
        queue.push(peer);
      }
    }
  }
}

export function markBuildToolsAndConfigs(
  cwd: string,
  usedPackages: Set<string>,
  reachableFiles: Set<string>,
): void {
  const packageJson = readJson(path.join(cwd, "package.json"));
  if (!packageJson) return;

  const declared = Object.keys({
    ...packageJson.dependencies,
    ...packageJson.devDependencies,
    ...packageJson.peerDependencies,
  });
  const scriptText = Object.values(packageJson.scripts ?? {}).join("\n");
  const manifestText = JSON.stringify(
    Object.fromEntries(
      Object.entries(packageJson).filter(
        ([field]) => !METADATA_FIELDS.has(field),
      ),
    ),
  );
  const configText = readConfigTexts(cwd);
  const searchable = `${scriptText}\n${manifestText}\n${configText}`;

  for (const name of declared) {
    const plugin = name.match(PLUGIN_NAME);
    const shortName = plugin?.[2];
    const scope = name.match(/^@([^/]+)\/(.+)$/);
    if (
      mentions(searchable, name) ||
      hasToolConfig(
        configText,
        CONFIG_NAMES[name] ?? name.replace(/^@/, "").split("/")[0],
      ) ||
      (shortName && mentions(configText + manifestText, shortName)) ||
      (scope &&
        (mentions(scriptText, scope[1]) || mentions(scriptText, scope[2]))) ||
      (name === "babel-plugin-react-compiler" &&
        /\breactCompiler\b/.test(configText)) ||
      TOOL_COMPANIONS.some(
        ([pattern, tool]) => pattern.test(name) && declared.includes(tool),
      )
    ) {
      usedPackages.add(name);
    }
  }

  const tsconfigPath = path.join(cwd, "tsconfig.json");
  if (
    /\b(?:tsc|tsup|typescript)\b/.test(scriptText) ||
    fs.existsSync(tsconfigPath)
  ) {
    usedPackages.add("typescript");
    if (fs.existsSync(tsconfigPath)) reachableFiles.add(tsconfigPath);
  }

  addInstalledRelations(cwd, declared, scriptText, usedPackages);
}

export function markPeersOfUsedPackages(
  cwd: string,
  usedPackages: Set<string>,
): void {
  const packageJson = readJson(path.join(cwd, "package.json"));
  if (!packageJson) return;
  addInstalledRelations(
    cwd,
    Object.keys({
      ...packageJson.dependencies,
      ...packageJson.devDependencies,
      ...packageJson.peerDependencies,
    }),
    "",
    usedPackages,
  );
}
