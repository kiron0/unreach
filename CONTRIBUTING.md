# Contributing

Bug reports, false results, and pull requests are welcome.

## Report a wrong result

[Open an issue](https://github.com/kiron0/unreach/issues) with:

- What Unreach listed, and why it is still in use
- The smallest set of files that shows the problem
- The output of `unreach --version` and `node --version`

A small example is worth more than a long description.

## Set up the project

You need [Bun](https://bun.sh) and Node.js 20.19 or newer, or 22.12 or newer.

```bash
git clone https://github.com/kiron0/unreach.git
cd unreach
bun install
bun run build
node dist/cli.js scan ../some-project
```

| Command             | What it does    |
| ------------------- | --------------- |
| `bun run build`     | Build `dist`    |
| `bun run test`      | Run the tests   |
| `bun run typecheck` | Check types     |
| `bun run format`    | Format the code |

## Find your way around

| Path                           | What is there                               |
| ------------------------------ | ------------------------------------------- |
| `src/cli.ts`                   | The command                                 |
| `src/cli`                      | Options, output, and running a scan         |
| `src/lib/project-files.ts`     | Listing the files of a project              |
| `src/lib/entry-points.ts`      | Finding where a project starts              |
| `src/lib/module-reader.ts`     | What one file declares, imports, and uses   |
| `src/lib/scope.ts`             | Matching each name to its declaration       |
| `src/lib/resolver.ts`          | Turning an import into a file               |
| `src/lib/analyzer/liveness.ts` | Following use from file to file             |
| `src/lib/analyzer/evidence.ts` | Looking for reasons a suspect may be in use |
| `src/lib/analyzer/findings.ts` | Turning what is left into results           |
| `tests/regression`             | Small projects with their expected results  |

## Send a change

1. Add a test that fails without your change. For wrong results, add a small project to `tests/regression/accuracy.test.ts`.
2. Run `bun run test` and `bun run typecheck`.
3. Open a pull request that says what was wrong and what changed.

When a rule is unsure, give the result a `reason` and mark it for review. A wrong result in the main list is worse than a missing one.

## Change these docs

The docs are in [their own repository](https://github.com/kiron0/unreach-docs). Each page has a link at the bottom to suggest a change.
