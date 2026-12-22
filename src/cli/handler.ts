import chalk from "chalk";
import * as fs from "fs";
import * as path from "path";
import { isError, UnreachError } from "../core/errors.js";
import { ReachabilityAnalyzer } from "../lib/analyzer/index.js";
import {
  ConfigLoader,
  ConfigValidationError,
  type UnreachConfig,
} from "../lib/config.js";
import { EntryPointDetector } from "../lib/entry-points.js";
import { ResultFormatter } from "../lib/formatter.js";
import { DependencyGraph } from "../lib/graph.js";
import { ProjectFiles } from "../lib/project-files.js";
import type { ScanOptions, ScanResult } from "../types/index.js";
import { BenchmarkTracker } from "../utils/benchmark.js";
import { getFormatExtension, type OutputFormat } from "../utils/export.js";
import { readJson } from "../utils/json.js";
import { resolveDirectoryPath } from "../utils/path-utils.js";
import {
  stripControlCharacters,
  withRelativePaths,
} from "../utils/sanitize.js";
import {
  canCheckForUpdates,
  checkForUpdates,
  displayUpdateNotification,
  type UpdateCheck,
} from "../utils/version-check.js";
import { getPackageVersion } from "../utils/version.js";
import { generateDependencyGraph } from "../utils/visualization.js";

interface ScanTarget {
  directory: string;
  entryFile: string | null;
}

function resolveTarget(target: string): ScanTarget | UnreachError {
  const targetPath = resolveDirectoryPath(target);
  let stats: fs.Stats;
  try {
    stats = fs.statSync(targetPath);
  } catch {
    return UnreachError.directoryNotFound(target);
  }
  if (stats.isDirectory()) return { directory: targetPath, entryFile: null };
  if (!stats.isFile()) return UnreachError.notADirectory(target);

  let directory = path.dirname(targetPath);
  while (!fs.existsSync(path.join(directory, "package.json"))) {
    const parent = path.dirname(directory);
    if (parent === directory) {
      return { directory: path.dirname(targetPath), entryFile: targetPath };
    }
    directory = parent;
  }
  return { directory, entryFile: targetPath };
}

function countDeclaredPackages(directory: string): number {
  const packageJson = readJson(path.join(directory, "package.json"));
  return Object.keys({
    ...packageJson?.dependencies,
    ...packageJson?.devDependencies,
    ...packageJson?.peerDependencies,
  }).length;
}

function printEntryPoints(entryPoints: string[], directory: string): void {
  console.log(
    chalk.green.bold(`\n📌 Found ${entryPoints.length} entry point(s):`),
  );
  for (const entry of entryPoints.slice(0, 20)) {
    console.log(
      chalk.gray(
        `   • ${stripControlCharacters(path.relative(directory, entry))}`,
      ),
    );
  }
  if (entryPoints.length > 20) {
    console.log(chalk.gray(`   ... and ${entryPoints.length - 20} more`));
  }
}

function writeReports(
  formatter: ResultFormatter,
  result: ScanResult,
  formats: OutputFormat[],
  options: ScanOptions,
  directory: string,
): void {
  const reportDirectory = options.exportPath
    ? path.resolve(options.exportPath)
    : path.join(directory, "reports");
  fs.mkdirSync(reportDirectory, { recursive: true });

  const suffix = options.history
    ? `-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, -5)}`
    : "";
  const shareable = withRelativePaths(result, directory);

  for (const format of formats) {
    const filePath = path.join(
      reportDirectory,
      `unreach-report${suffix}.${getFormatExtension(format)}`,
    );
    fs.writeFileSync(
      filePath,
      formatter.formatForExport(shareable, format),
      "utf-8",
    );
    if (!options.quiet) {
      console.log(chalk.green(`Report written to ${filePath}`));
    }
  }
}

function formatError(error: UnreachError, debug: boolean = false): string {
  let message = `\n${chalk.red.bold("❌ Error:")} ${chalk.red(error.message)}\n`;
  if (error.suggestion) {
    message += `\n${chalk.yellow("💡 Suggestion:")}\n${chalk.gray(error.suggestion)}\n`;
  }
  if (error.cause) {
    message += `\n${chalk.blue("📋 Details:")} ${chalk.gray(error.cause.message)}\n`;
    if (debug && error.cause.stack) {
      message += `\n${chalk.gray("🔍 Stack Trace:")}\n${chalk.gray(error.cause.stack)}\n`;
    }
  }
  if (debug && error.stack) {
    message += `\n${chalk.gray("🔍 Error Stack:")}\n${chalk.gray(error.stack)}\n`;
  }
  return message;
}
export async function runScan(
  options: ScanOptions,
): Promise<void | UnreachError> {
  const debug = options.debug || false;
  const target = resolveTarget(options.cwd || process.cwd());
  if (isError(target)) return target;
  const { directory, entryFile } = target;

  try {
    const configLoader = new ConfigLoader(directory);
    let rawConfig: UnreachConfig | null;
    try {
      rawConfig = configLoader.load(options.noConfig || false);
    } catch (error) {
      if (error instanceof ConfigValidationError) {
        return UnreachError.configError(error.message);
      }
      throw error;
    }
    const config = configLoader.mergeWithDefaults(rawConfig);
    options.watchRateLimit = config.watchRateLimit;

    const formats = [options.export ?? []].flat();
    const isVerboseOutput = !options.quiet && formats.length === 0;
    const showProgress = isVerboseOutput && !options.noProgress;
    const benchmark = options.benchmark ? new BenchmarkTracker() : null;

    if (isVerboseOutput) {
      console.log(chalk.cyan.bold("🔍 Scanning codebase..."));
      if (rawConfig) {
        console.log(chalk.gray("   Using configuration file"));
      }
    }

    const requestedEntries = options.entry
      ? [options.entry].flat()
      : entryFile
        ? [entryFile]
        : (config.entryPoints ?? []);
    for (const entry of requestedEntries) {
      if (!fs.existsSync(path.resolve(directory, entry))) {
        return UnreachError.entryPointNotFound(entry);
      }
    }

    benchmark?.startParse();
    const files = new ProjectFiles(directory);
    const entryPoints = await new EntryPointDetector(
      directory,
      files,
    ).detectEntryPoints(requestedEntries);
    const graph = new DependencyGraph(directory, config, files);
    await graph.build(
      entryPoints,
      showProgress,
      options.noIncremental !== true,
      options.verbose || false,
    );
    const nodeCount = graph.getNodes().size;
    const { hits, misses } = graph.getCacheStats();
    benchmark?.endParse(nodeCount, hits, misses);

    if (entryPoints.length === 0 && nodeCount > 0) {
      graph.markUnimportedAsEntryPoints();
      if (!options.quiet) {
        console.warn(
          chalk.yellow(
            "\n⚠️  No entry points found. Treating every file that nothing imports as an entry point, so unused files are not reported. Pass --entry to fix this.",
          ),
        );
      }
    }

    if (isVerboseOutput) {
      if (entryPoints.length > 0) printEntryPoints(entryPoints, directory);
      console.log(
        chalk.gray(`   Analyzed ${chalk.white.bold(nodeCount)} file(s)\n`),
      );
      console.log(chalk.blue("🔬 Analyzing reachability..."));
    }

    benchmark?.startAnalysis();
    const analyzer = new ReachabilityAnalyzer(graph, directory, config);
    const result = analyzer.analyze();
    benchmark?.endAnalysis();

    if (isVerboseOutput) console.log(chalk.gray("   Analysis complete\n"));

    const formatter = new ResultFormatter();
    if (formats.length > 0) {
      writeReports(formatter, result, formats, options, directory);
    } else if (!options.quiet) {
      console.log(formatter.format(result, undefined, options.groupBy));
    }

    if (options.stats && !options.quiet) {
      console.log(
        formatter.formatSummary(result, {
          totalFiles: nodeCount,
          totalPackages: countDeclaredPackages(directory),
          entryPoints: entryPoints.length,
        }),
      );
    }

    if (options.fix) {
      console.warn(
        chalk.yellow(
          "\n⚠️  --fix does nothing yet. Remove unused code by hand.",
        ),
      );
    }

    if (options.visualize) {
      const outputPath = path.join(directory, "unreach-dg.html");
      generateDependencyGraph(graph, outputPath, directory);
      if (!options.quiet) {
        console.log(
          chalk.green(`\n📊 Dependency graph written to ${outputPath}`),
        );
      }
    }

    analyzer.clearMemory();
    graph.clearMemory();

    if (benchmark && !options.quiet) {
      console.log(chalk.cyan(benchmark.formatMetrics(benchmark.getMetrics())));
    }
  } catch (error) {
    if (error instanceof UnreachError) return error;
    const cause = error instanceof Error ? error : undefined;
    if (debug && cause?.stack) {
      console.error(chalk.gray("\n🔍 Debug Stack Trace:\n"));
      console.error(chalk.gray(cause.stack));
    }
    return UnreachError.analysisError(cause?.message ?? String(error), cause);
  }
}

export async function runWithExit(
  options: ScanOptions & { command?: string },
): Promise<void> {
  if (options.watch) {
    const { FileWatcher } = await import("../utils/watch.js");
    const watcher = new FileWatcher(options.cwd || process.cwd(), options);

    const shutdown = () => {
      watcher.stop();
      process.exit(0);
    };

    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);

    await watcher.start();
    return;
  }
  let update: UpdateCheck | null = null;
  const currentVersion = getPackageVersion();
  if (!options.quiet && !options.debug && canCheckForUpdates()) {
    void checkForUpdates(currentVersion, "unreach", true).then((result) => {
      update = result;
    });
  }

  const result = await runScan(options);
  if (isError(result)) {
    console.error(formatError(result, options.debug));
    console.error(
      chalk.gray("\n  If this issue persists, please report it at:"),
    );
    console.error(chalk.cyan("  https://github.com/kiron0/unreach/issues\n"));
    process.exitCode = 1;
    return;
  }

  const finished = update as UpdateCheck | null;
  if (finished?.hasUpdate && finished.latestVersion) {
    displayUpdateNotification(
      currentVersion,
      finished.latestVersion,
      options.cwd,
    );
  }
}
