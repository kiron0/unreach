import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const FILE_COUNT = 450;
const root = fs.mkdtempSync(path.join(os.tmpdir(), "unreach smoke "));
const run = (command, cwd) =>
  execSync(command, {
    cwd,
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "inherit"],
  });

run(
  `bun pm pack --ignore-scripts --quiet --destination "${root}"`,
  process.cwd(),
);
const tarball = fs.readdirSync(root).find((name) => name.endsWith(".tgz"));

const write = (name, content) => {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
};
write(
  "package.json",
  JSON.stringify({ name: "smoke", type: "module", main: "src/index.ts" }),
);
write(
  "unreach.config.ts",
  'import type { UnreachConfig } from "unreach";\nexport default { rules: { unusedConfigs: false } } satisfies UnreachConfig;\n',
);
const numbers = Array.from({ length: FILE_COUNT }, (_, index) => index);
for (const index of numbers) {
  write(
    `src/parts/part${index}.ts`,
    `export const used${index} = ${index};\nexport const dead${index} = ${index};\n`,
  );
}
write(
  "src/index.ts",
  numbers
    .map(
      (i) =>
        `import { used${i} } from "./parts/part${i}";\nconsole.log(used${i});`,
    )
    .join("\n"),
);
write("src/orphan.ts", "export const orphan = 1;\n");

run(`bun add --dev "./${tarball}"`, root);
const scan = () => {
  run("node node_modules/unreach/dist/cli.js scan --quiet --export json", root);
  return JSON.parse(
    fs.readFileSync(path.join(root, "reports/unreach-report.json"), "utf-8"),
  );
};

const cold = scan();
assert.deepEqual(
  cold.unusedFiles.map(({ file }) => file),
  ["src/orphan.ts"],
);
assert.equal(cold.unusedExports.length, FILE_COUNT);
assert.deepEqual(cold.unusedPackages, []);
assert.deepEqual(scan(), cold);
fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
console.log("The packed tarball works");
