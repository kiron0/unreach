import chalk from "chalk";
import * as fs from "fs";
import * as path from "path";
import { runScan } from "../cli/handler.js";
import {
  BUILD_DIRECTORIES,
  COMPONENT_EXTENSIONS,
  SCRIPT_EXTENSIONS,
  STYLE_EXTENSIONS,
} from "../lib/file-kinds.js";
import type { ScanOptions } from "../types/index.js";

const WATCHED_EXTENSIONS = new Set([
  ...SCRIPT_EXTENSIONS,
  ...COMPONENT_EXTENSIONS,
  ...STYLE_EXTENSIONS,
  ".json",
  ".html",
]);
const IGNORED_SEGMENTS = new Set(["node_modules", ".git", ".unreach"]);
const DEBOUNCE_MS = 500;

export class FileWatcher {
  private watchers: Map<string, fs.FSWatcher> = new Map();
  private isWatching: boolean = false;
  private readonly scanOptions: ScanOptions;
  private readonly cwd: string;
  private debounceTimer: NodeJS.Timeout | null = null;
  private rateLimitTimer: NodeJS.Timeout | null = null;
  private lastScanTime: number = 0;
  private isScanning: boolean = false;
  private isRescanQueued: boolean = false;

  constructor(cwd: string, scanOptions: ScanOptions) {
    this.cwd = cwd;
    this.scanOptions = { ...scanOptions, watch: false };
  }

  private get minScanInterval(): number {
    return Math.max(100, 1000 / (this.scanOptions.watchRateLimit ?? 1));
  }

  async start(): Promise<void> {
    if (this.isWatching) return;
    this.isWatching = true;

    console.log(
      chalk.cyan.bold(
        "\n👀 Watch mode enabled. Monitoring for file changes...",
      ),
    );
    console.log(chalk.gray("   Press Ctrl+C to stop watching.\n"));

    await this.performScan();
    if (this.isWatching) await this.watchDirectory(this.cwd);
  }

  isRelevantChange(filename: string): boolean {
    const segments = filename.split(/[\\/]/);
    if (
      segments.some((segment) => IGNORED_SEGMENTS.has(segment)) ||
      BUILD_DIRECTORIES.includes(segments[0])
    ) {
      return false;
    }
    const { exportPath } = this.scanOptions;
    if (exportPath) {
      const fromExports = path.relative(
        path.resolve(exportPath),
        path.resolve(this.cwd, filename),
      );
      if (/^unreach-report[\w-]*\.\w+$/.test(fromExports)) return false;
    }
    return WATCHED_EXTENSIONS.has(path.extname(filename).toLowerCase());
  }

  private async watchDirectory(dir: string): Promise<void> {
    try {
      if (!fs.statSync(dir).isDirectory()) return;
      const watcher = fs.watch(
        dir,
        { recursive: true },
        (_eventType, filename) => {
          if (filename && this.isRelevantChange(filename)) this.debounceScan();
        },
      );
      watcher.on("error", (error) => {
        if (this.isWatching) this.warn(dir, error);
      });
      this.watchers.set(dir, watcher);
    } catch (error) {
      if (this.isWatching) this.warn(dir, error);
    }
  }

  private warn(dir: string, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(chalk.yellow(`⚠️  Cannot watch ${dir}: ${message}`));
  }

  private debounceScan(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.performScanWithRateLimit();
    }, DEBOUNCE_MS);
  }

  private async performScanWithRateLimit(): Promise<void> {
    if (this.isScanning) {
      this.isRescanQueued = true;
      return;
    }

    const elapsed = Date.now() - this.lastScanTime;
    if (elapsed < this.minScanInterval) {
      this.rateLimitTimer ??= setTimeout(() => {
        this.rateLimitTimer = null;
        void this.performScanWithRateLimit();
      }, this.minScanInterval - elapsed);
      return;
    }

    console.log(chalk.cyan("\n🔄 File change detected. Re-scanning...\n"));
    await this.performScan();
    this.lastScanTime = Date.now();

    if (this.isRescanQueued) {
      this.isRescanQueued = false;
      this.debounceScan();
    }
  }

  private async performScan(): Promise<void> {
    if (!this.isWatching) return;
    this.isScanning = true;

    try {
      const result = await runScan(this.scanOptions);
      if (result && "message" in result) {
        console.error(chalk.red(`\n❌ Error: ${result.message}\n`));
      } else {
        console.log(
          chalk.green("\n✅ Scan complete. Watching for changes...\n"),
        );
      }
    } catch (error) {
      console.error(
        chalk.red(
          `\n❌ Unexpected error during scan: ${error instanceof Error ? error.message : String(error)}\n`,
        ),
      );
    } finally {
      this.isScanning = false;
    }
  }

  stop(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    if (this.rateLimitTimer) clearTimeout(this.rateLimitTimer);
    this.debounceTimer = null;
    this.rateLimitTimer = null;
    this.isRescanQueued = false;

    for (const watcher of this.watchers.values()) watcher.close();
    this.watchers.clear();

    if (!this.isWatching) return;
    this.isWatching = false;
    console.log(chalk.gray("\n👋 Watch mode stopped.\n"));
  }
}
