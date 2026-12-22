# Unreach

Find the code your JavaScript or TypeScript project no longer reaches.

Unreach starts at your entry points, follows every import, and lists what it never arrives at: files, exports, imports, packages, types, variables, CSS classes, and assets.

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

Found 3 unused items. Review each one before you remove it.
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

Requires Node.js 20.12 or newer.

## License

MIT
