import * as fs from "fs";
import * as path from "path";
import { escapeRegExp } from "../../utils/glob.js";
import { readJson } from "../../utils/json.js";
import type { DependencyGraph } from "../graph.js";
import { readManifest } from "./installed-packages.js";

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
const FRAMEWORK_HELPERS: Record<string, string[]> = {
  sharp: ["next", "astro", "nuxt", "gatsby"],
  "@swc/helpers": ["next", "@swc/core"],
};
const TOOL_COMPANIONS: Array<[RegExp, string]> = [
  [/^@vitest\//, "vitest"],
  [/^(?:react-dom|@next\/)/, "next"],
  [/^(?:ts-jest|babel-jest|jest-environment-)/, "jest"],
];

export function mentions(text: string, name: string): boolean {
  return new RegExp(`(?<![\\w@/.-])${escapeRegExp(name)}(?![\\w-])`).test(text);
}

function readConfigTexts(graph: DependencyGraph): string {
  return graph.files
    .match(TOOL_CONFIG_PATTERNS)
    .map((file) => `${path.posix.basename(file)}\n${graph.readText(file)}`)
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
    declared.map((name) => [name, readManifest(cwd, name)]),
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

export function markToolPackages(
  graph: DependencyGraph,
  usedPackages: Set<string>,
): void {
  const cwd = graph.files.root;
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
  const configText = readConfigTexts(graph);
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
      FRAMEWORK_HELPERS[name]?.some((host) => declared.includes(host)) ||
      TOOL_COMPANIONS.some(
        ([pattern, tool]) => pattern.test(name) && declared.includes(tool),
      )
    ) {
      usedPackages.add(name);
    }
  }

  if (
    /\b(?:tsc|tsup|typescript)\b/.test(scriptText) ||
    fs.existsSync(path.join(cwd, "tsconfig.json"))
  ) {
    usedPackages.add("typescript");
  }

  addInstalledRelations(cwd, declared, scriptText, usedPackages);
}

export function findDependent(
  cwd: string,
  name: string,
  usedPackages: Set<string>,
): string | null {
  for (const host of usedPackages) {
    const manifest = readManifest(cwd, host);
    if (manifest?.dependencies && name in manifest.dependencies) return host;
  }
  return null;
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
