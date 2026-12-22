# Unreach

Find the code your JavaScript or TypeScript project no longer reaches.

Unreach follows every import from your entry points, name by name. Then it searches the rest of your project for signs that a suspect is still in use, and lists what is left: files, exports, imports, packages, types, variables, CSS classes, and assets.

```bash
npx unreach@latest scan
```

```text
Unused packages: 1
  - moment (^2.30.1)

Unused exports: 1
  - formatDate [src/utils/date.ts:18:17]

Unused files: 1
  - src/legacy/old-tax.ts

Check before removing: 1
  - file scripts/import-users.ts  files in scripts are often run by hand or by a tool

Found 3 unused items, and 1 more to check.
```

It never edits your code, and nothing about your project leaves your machine.

## Common options

```bash
unreach scan --entry src/index.ts,src/cli.ts
unreach scan --export json,html
unreach scan --watch
```

## Configuration

Create `unreach.config.js` next to your `package.json`:

```js
export default {
  entryPoints: ["src/index.ts"],
  ignore: {
    packages: ["pg"],
  },
};
```

## Documentation

[unreach.js.org](https://unreach.js.org)

Requires Node.js 20.19 or newer, or 22.12 or newer.

## License

MIT
