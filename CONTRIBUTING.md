# Contributing

Bug reports, false results, and pull requests are welcome.

## Report a wrong result

[Open an issue](https://github.com/kiron0/unreach/issues) with:

- What Unreach listed, and why it is still in use
- The smallest set of files that shows the problem
- The output of `unreach --version` and `node --version`

A small example is worth more than a long description.

## Set up the project

You need Node.js 20.12 or newer.

```bash
git clone https://github.com/kiron0/unreach.git
cd unreach
npm install
npm run build
node dist/cli.js scan ../some-project
```

| Command             | What it does    |
| ------------------- | --------------- |
| `npm run build`     | Build `dist`    |
| `npm test`          | Run the tests   |
| `npm run typecheck` | Check types     |
| `npm run format`    | Format the code |

## Find your way around

| Path                       | What is there                              |
| -------------------------- | ------------------------------------------ |
| `src/cli.ts`               | The command                                |
| `src/cli`                  | Options, output, and running a scan        |
| `src/lib/entry-points.ts`  | Finding where a project starts             |
| `src/lib/parser.ts`        | Reading one file                           |
| `src/lib/resolver.ts`      | Turning an import into a file              |
| `src/lib/graph.ts`         | The map of all files                       |
| `src/lib/analyzer`         | Walking the map                            |
| `src/lib/analyzer/finders` | One file for each check                    |
| `tests/regression`         | Small projects with their expected results |

## Send a change

1. Add a test that fails without your change. For wrong results, add a small project to `tests/regression/accuracy.test.ts`.
2. Run `npm test` and `npm run typecheck`.
3. Open a pull request that says what was wrong and what changed.

When a rule is unsure, it should keep quiet. Missing an unused item is a smaller problem than listing one that is in use.

## Change these docs

The docs are in [their own repository](https://github.com/kiron0/unreach-docs). Each page has a link at the bottom to suggest a change.
