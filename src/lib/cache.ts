import * as fs from "fs";
import * as path from "path";
import type { DependencyNode } from "../types/index.js";
import { getPackageVersion } from "../utils/version.js";

export interface FileStamp {
  mtime: number;
  ctime: number;
  size: number;
}
export interface CacheEntry {
  stamp: FileStamp;
  node: DependencyNode;
}

const CACHE_FORMAT = 3;
const MAP_FIELDS = [
  "importDetails",
  "exports",
  "reExports",
  "symbols",
  "uses",
] as const;

function encode(_key: string, value: unknown): unknown {
  if (value instanceof Map || value instanceof Set) return Array.from(value);
  return value;
}

function decode(raw: any): DependencyNode {
  for (const field of MAP_FIELDS) raw[field] = new Map(raw[field]);
  raw.strings = new Set(raw.strings);
  raw.isEntryPoint = false;
  return raw;
}

export function stampOf(filePath: string): FileStamp | null {
  try {
    const { mtimeMs, ctimeMs, size } = fs.statSync(filePath);
    return { mtime: mtimeMs, ctime: ctimeMs, size };
  } catch {
    return null;
  }
}

export class AnalysisCache {
  private readonly directory: string;
  private readonly file: string;
  private readonly version = `${CACHE_FORMAT}:${getPackageVersion()}`;

  constructor(private readonly cwd: string) {
    this.directory = path.join(cwd, ".unreach");
    this.file = path.join(this.directory, "cache.json");
  }

  load(): Map<string, CacheEntry> {
    try {
      const data = JSON.parse(fs.readFileSync(this.file, "utf-8"));
      if (data?.version !== this.version || data.root !== this.cwd) {
        return new Map();
      }
      return new Map(
        data.files.map(({ stamp, node }: CacheEntry) => [
          node.file,
          { stamp, node: decode(node) },
        ]),
      );
    } catch {
      return new Map();
    }
  }

  save(entries: CacheEntry[]): void {
    const temporaryFile = `${this.file}.${process.pid}.tmp`;
    try {
      fs.mkdirSync(this.directory, { recursive: true });
      const ignoreFile = path.join(this.directory, ".gitignore");
      if (!fs.existsSync(ignoreFile)) fs.writeFileSync(ignoreFile, "*\n");
      fs.writeFileSync(
        temporaryFile,
        JSON.stringify(
          { version: this.version, root: this.cwd, files: entries },
          encode,
        ),
      );
      fs.renameSync(temporaryFile, this.file);
    } catch {
      try {
        fs.rmSync(temporaryFile, { force: true });
      } catch {}
    }
  }
}

export function isSameStamp(
  first: FileStamp | undefined,
  second: FileStamp,
): boolean {
  return (
    first !== undefined &&
    first.mtime === second.mtime &&
    first.ctime === second.ctime &&
    first.size === second.size
  );
}
