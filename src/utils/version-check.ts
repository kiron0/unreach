import chalk from "chalk";
import * as https from "https";
import { detectPackageManager } from "./package-manager.js";

export interface UpdateCheck {
  hasUpdate: boolean;
  latestVersion: string | null;
}

const VERSION = /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/;
const TIMEOUT_MS = 3000;
const MAX_RESPONSE_BYTES = 64 * 1024;

export function canCheckForUpdates(): boolean {
  return (
    process.stdout.isTTY === true &&
    !process.env.CI &&
    !process.env.NO_UPDATE_NOTIFIER
  );
}

export async function checkForUpdates(
  currentVersion: string,
  packageName: string = "unreach",
  isBackground: boolean = false,
): Promise<UpdateCheck> {
  const latestVersion = await fetchLatestVersion(packageName, isBackground);
  return {
    hasUpdate:
      latestVersion !== null &&
      compareVersions(currentVersion, latestVersion) < 0,
    latestVersion,
  };
}

function fetchLatestVersion(
  packageName: string,
  isBackground: boolean,
): Promise<string | null> {
  return new Promise((resolve) => {
    const request = https.get(
      {
        hostname: "registry.npmjs.org",
        path: `/-/package/${encodeURIComponent(packageName)}/dist-tags`,
        headers: { "User-Agent": "unreach-cli", Accept: "application/json" },
        timeout: TIMEOUT_MS,
        agent: false,
      },
      (response) => {
        if (response.statusCode !== 200) {
          response.resume();
          resolve(null);
          return;
        }
        let body = "";
        response.setEncoding("utf-8");
        response.on("data", (chunk: string) => {
          body += chunk;
          if (body.length > MAX_RESPONSE_BYTES) request.destroy();
        });
        response.on("error", () => resolve(null));
        response.on("close", () => resolve(null));
        response.on("end", () => {
          try {
            const latest: unknown = JSON.parse(body).latest;
            resolve(
              typeof latest === "string" && VERSION.test(latest)
                ? latest
                : null,
            );
          } catch {
            resolve(null);
          }
        });
      },
    );
    if (isBackground) request.on("socket", (socket) => socket.unref());
    request.on("error", () => resolve(null));
    request.on("timeout", () => request.destroy());
  });
}

export function compareVersions(first: string, second: string): number {
  const parse = (version: string) => {
    const [core, prerelease] = version.split(/-(.*)/s);
    return { numbers: core.split(".").map(Number), prerelease };
  };
  const a = parse(first);
  const b = parse(second);

  for (let i = 0; i < 3; i++) {
    const difference = (a.numbers[i] || 0) - (b.numbers[i] || 0);
    if (difference !== 0) return Math.sign(difference);
  }
  if (a.prerelease === b.prerelease) return 0;
  if (!a.prerelease) return 1;
  if (!b.prerelease) return -1;
  return Math.sign(
    a.prerelease.localeCompare(b.prerelease, "en", { numeric: true }),
  );
}

export function displayUpdateNotification(
  currentVersion: string,
  latestVersion: string,
  cwd?: string,
): void {
  const { globalInstallCommand } = detectPackageManager(cwd);
  console.log(
    chalk.yellow(
      `\n⚠️  Update available: ${chalk.bold(currentVersion)} → ${chalk.bold(latestVersion)}`,
    ),
  );
  console.log(
    chalk.gray(
      `   Run ${chalk.cyan(`${globalInstallCommand} unreach`)} to update\n`,
    ),
  );
}
