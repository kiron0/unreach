<div align="center">

<img src="https://raw.githubusercontent.com/kiron0/unreach/main/images/icon.png" alt="" width="96" height="96">

# Unreach

Find the code your JavaScript or TypeScript project no longer reaches.<br>
Unreach follows every import from your entry points, then double-checks each suspect before it calls anything unused.

[Documentation](https://unreach.js.org) · [Quick start](https://unreach.js.org/getting-started) · [Examples](https://unreach.js.org/examples) · [Configuration](https://unreach.js.org/configuration)

</div>

## See what you can remove

```bash
npx unreach@latest scan
```

```text
Unused packages: 1
  - moment (^2.30.1)

Unused exports: 2
  - oldTotal [src/cart/price.ts:1:17]  still used in its own file, so remove only the export
  - formatDate [src/utils/date.ts:5:17]

Unused files: 1
  - src/legacy/old-tax.ts

Check before removing: 1
  - file scripts/import-users.ts  files in scripts are often run by hand or by a tool

Found 4 unused items, and 1 more to check.
```

Items that may still be in use are listed apart, with the reason. You get a list, and you decide. Unreach never edits your code.

## Share it with your team

Add `--export html` to get a page anyone can open. There is also JSON, CSV, TSV, and Markdown for scripts, spreadsheets, and pull requests.

<img src="https://raw.githubusercontent.com/kiron0/unreach/main/images/report.png" alt="An Unreach report that lists one unused package, two unused exports, one unused file, and one item to check" width="800">

## And the rest

| Feature                    | Details                                                                                                           |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| **Eleven checks**          | Files, exports, imports, packages, functions, variables, types, CSS classes, assets, scripts, and config settings |
| **Follows single names**   | Through `export * from`, renamed exports, `import * as`, and dynamic imports                                      |
| **Checks its own results** | Looks for signs of use in config files, CI workflows, strings, and installed packages                             |
| **Finds what comes next**  | Also lists code that only other unused code needs                                                                 |
| **Knows your framework**   | Finds the pages and routes of Next.js, Nuxt, SvelteKit, Astro, Remix, Angular, and more                           |
| **Monorepos**              | Scans every workspace package together                                                                            |
| **Watch mode**             | Scans again when you save                                                                                         |
| **Import graph**           | `--visualize` draws how your files are connected                                                                  |

It reads TypeScript, JavaScript, Vue, Svelte, Astro, and MDX files. Scanning happens on your machine, and no part of your code is sent anywhere.

## Quick start

You need [Node.js](https://nodejs.org) 20.19 or newer, or 22.12 or newer. To keep everyone on the same version, add Unreach to your project:

```bash
npm install --save-dev unreach
npx unreach scan
```

The first lines show the entry points it found. If one is missing, the code behind it looks unused, so add it yourself:

```bash
npx unreach scan --entry src/index.ts,src/worker.ts
```

## Commands

| Command                           | What it does                                |
| --------------------------------- | ------------------------------------------- |
| `unreach scan`                    | Scan the current folder                     |
| `unreach scan ../my-app`          | Scan another folder                         |
| `unreach scan --export json,html` | Write reports to `reports`                  |
| `unreach scan --watch`            | Scan again when a file changes              |
| `unreach scan --group-by file`    | Group the results by file                   |
| `unreach scan --visualize`        | Write the import graph to `unreach-dg.html` |
| `unreach check-update`            | Look for a newer version                    |

The [command reference](https://unreach.js.org/cli-reference) lists every option.

## Settings

Unreach works without a configuration file. To change something, create `unreach.config.js` next to your `package.json`:

```js
export default {
  entryPoints: ["src/index.ts"],
  ignore: {
    packages: ["pg"],
  },
};
```

| Setting             | Default             | Purpose                              |
| ------------------- | ------------------- | ------------------------------------ |
| `entryPoints`       | Found automatically | Files where your project starts      |
| `ignore`            | Nothing             | Results to hide                      |
| `excludePatterns`   | `[]`                | Files to leave out completely        |
| `rules`             | Every check is on   | Turn single checks off               |
| `testFileDetection` | On                  | Which files are tests                |
| `maxFileSize`       | `10485760` (10 MB)  | Skip larger files                    |
| `watchRateLimit`    | `1`                 | Most scans per second with `--watch` |

## Before you remove anything

- Unreach reads your code without running it, so it cannot see everything. Run your build and tests after you remove something.
- A scan ends with exit code `0` even when it finds something. To fail a build, [check the JSON report](https://unreach.js.org/examples#fail-when-something-is-unused).
- To keep an export that code outside your project uses, put `/** @public */` above it.
- Your configuration file is run as code. Use `--no-config` when you scan a project you do not trust.

Is something in the list still in use? [Troubleshooting](https://unreach.js.org/troubleshooting) covers the usual reasons.

## Links

[Website](https://unreach.js.org) · [Changelog](https://github.com/kiron0/unreach/blob/main/CHANGELOG.md) · [Report a bug](https://github.com/kiron0/unreach/issues) · [Contribute](https://github.com/kiron0/unreach/blob/main/CONTRIBUTING.md) · [MIT license](https://github.com/kiron0/unreach/blob/main/LICENSE)
