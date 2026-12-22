import { defineConfig } from "tsup";

const shared = {
  format: ["esm" as const],
  target: "node20",
  treeshake: true,
  splitting: false,
  bundle: true,
};

export default defineConfig([
  {
    ...shared,
    entry: ["./src/index.ts"],
    dts: true,
  },
  {
    ...shared,
    entry: ["./src/cli.ts"],
    minify: "terser",
    banner: { js: "#!/usr/bin/env node" },
  },
  {
    ...shared,
    entry: ["./src/worker.ts"],
    minify: "terser",
  },
]);
