# Changelog

## Unreleased

### New engine

- Files are read by a native parser, on several cores in large projects. A project with 3,000 files takes 0.9 seconds instead of 16, and 0.3 seconds when nothing changed.
- Names are matched to their declaration, so two things with the same name are told apart.
- Use is followed from one declaration to the next. Code that only unused code needs is listed too.
- Only the members you use count for `import * as` and for dynamic imports.
- Every suspect is checked against config files, pipelines, strings, and installed packages. Doubtful items are listed apart, with a reason.
- Exports that are still used in their own file say so.
- `/** @public */` keeps an export.
- Files that Git ignores are skipped, unless your code imports them.
- Reports have `confidence`, `reason`, and `action` fields. CSV and TSV have two new columns.
- TypeScript is no longer installed with the package.

### Results are correct

- `export const`, `export function`, and `export class` are now checked. Before, only `export { name }` was.
- The second scan gives the same result as the first. The cache used to lose all exports and imports.
- Files with type assertions or generic arrow functions no longer fail to parse.
- A file with a syntax error keeps its imports, so the files it uses are not listed.
- Path aliases, `package.json` imports, workspace packages, and `.mjs`, `.cjs`, `.mts`, and `.cts` files are resolved.
- Vue, Svelte, Astro, and MDX files are read.
- Named imports next to a default import, renamed exports, and exports passed through several files count as used.
- Unused names in an import are listed. Imports of JSON files and images are no longer listed by mistake.
- Packages used by stylesheets, config files, scripts, and peer dependencies count as used.
- Class names in `clsx`, template strings, and CSS modules count as used.
- Images and fonts that nothing refers to are listed.
- Entry points are found before the first build, and for every page of a Next.js app, not only the first ten.

### Fixed

- Configuration files load. They were ignored in the published build.
- TypeScript configuration no longer needs `ts-node`.
- A configuration file with an error stops the scan instead of being skipped.
- `--no-progress`, `--no-incremental`, `--quiet`, and `--interactive` work.
- `--export markdown` works, and an unknown format is an error.
- `--watch` no longer scans in a loop, runs two scans at once, or ignores `watchRateLimit`.
- `ignore.files` matches paths relative to the project.
- Long chains of imports no longer end in a stack overflow.
- Importing the package no longer starts the command.

### Security and privacy

- Reports contain paths relative to the project, not your home folder.
- File and export names are escaped in HTML, Markdown, CSV, and the import graph.
- The graph page loads a fixed version of its script and checks its hash.
- The update check is skipped in CI and when output is piped. Set `NO_UPDATE_NOTIFIER=1` to turn it off.
- `.gitignore` is no longer edited. The cache folder ignores itself.

### Changed

- Node.js 20.19 or newer, or 22.12 or newer, is required.
- The package is ES modules only.
- `--quiet` hides the results. Use it with `--export`.
- An unused default export is listed as `default`, with its local name next to it.
- Exports, imports, and types in a file that is unused are not listed separately.
- "Safe to remove: yes" is gone.
