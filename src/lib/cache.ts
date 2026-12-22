import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import type { DependencyNode } from "../types/index.js";
import { getPackageVersion } from "../utils/version.js";

export interface FileMetadata {
  path: string;
  hash: string;
  mtime: number;
  ctime?: number;
  size: number;
}

export interface CachedAST {
  node: DependencyNode;
  hash: string;
  timestamp: number;
  version?: string;
}

const CACHE_FORMAT = 2;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_CACHE_BYTES = 100 * 1024 * 1024;

function serializeCollections(_key: string, value: unknown): unknown {
  if (value instanceof Map) return Object.fromEntries(value);
  if (value instanceof Set) return Array.from(value);
  return value;
}

export class AnalysisCache {
  private readonly cacheDir: string;
  private readonly cacheFile: string;
  private readonly astCacheDir: string;
  private readonly version = `${CACHE_FORMAT}:${getPackageVersion()}`;

  constructor(cwd: string) {
    this.cacheDir = path.join(cwd, ".unreach");
    this.cacheFile = path.join(this.cacheDir, "cache.json");
    this.astCacheDir = path.join(this.cacheDir, "asts");
    this.ensureCacheDir();
  }

  private ensureCacheDir(): void {
    try {
      fs.mkdirSync(this.astCacheDir, { recursive: true });
      const ignoreFile = path.join(this.cacheDir, ".gitignore");
      if (!fs.existsSync(ignoreFile)) fs.writeFileSync(ignoreFile, "*\n");
    } catch {}
  }

  hashContent(content: string): string {
    return crypto.createHash("sha256").update(content).digest("hex");
  }

  getFileHash(filePath: string): string {
    try {
      return this.hashContent(fs.readFileSync(filePath, "utf-8"));
    } catch {
      return "";
    }
  }

  getFileMetadata(
    filePath: string,
    previous?: FileMetadata,
  ): FileMetadata | null {
    try {
      const { mtimeMs, ctimeMs, size } = fs.statSync(filePath);
      const isUntouched =
        previous !== undefined &&
        previous.mtime === mtimeMs &&
        previous.ctime === ctimeMs &&
        previous.size === size;
      return {
        path: filePath,
        hash: isUntouched ? previous.hash : this.getFileHash(filePath),
        mtime: mtimeMs,
        ctime: ctimeMs,
        size,
      };
    } catch {
      return null;
    }
  }

  loadCache(): Map<string, FileMetadata> {
    try {
      const data = JSON.parse(fs.readFileSync(this.cacheFile, "utf-8"));
      if (data?.version !== this.version || !Array.isArray(data.files)) {
        return new Map();
      }
      return new Map(data.files);
    } catch {
      return new Map();
    }
  }

  saveCache(cache: Map<string, FileMetadata>): void {
    const temporaryFile = `${this.cacheFile}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(
        temporaryFile,
        JSON.stringify({ version: this.version, files: Array.from(cache) }),
      );
      fs.renameSync(temporaryFile, this.cacheFile);
    } catch {
      fs.rmSync(temporaryFile, { force: true });
    }
  }

  getChangedFiles(
    currentFiles: string[],
    oldCache: Map<string, FileMetadata>,
  ): {
    changed: string[];
    new: string[];
    unchanged: string[];
    deleted: string[];
  } {
    const changed: string[] = [];
    const newFiles: string[] = [];
    const unchanged: string[] = [];
    const currentFileSet = new Set(currentFiles);
    const deleted = Array.from(oldCache.keys()).filter(
      (file) => !currentFileSet.has(file),
    );

    for (const file of currentFiles) {
      const previous = oldCache.get(file);
      const current = this.getFileMetadata(file, previous);
      if (!current) continue;

      if (!previous) {
        newFiles.push(file);
      } else if (previous.hash !== current.hash) {
        changed.push(file);
      } else {
        unchanged.push(file);
      }
    }

    return { changed, new: newFiles, unchanged, deleted };
  }

  getASTCachePath(filePath: string): string {
    const hash = crypto
      .createHash("sha256")
      .update(filePath)
      .digest("hex")
      .substring(0, 32);
    return path.join(this.astCacheDir, `${hash}.json`);
  }

  loadCachedAST(filePath: string, currentHash: string): DependencyNode | null {
    try {
      const cached: CachedAST = JSON.parse(
        fs.readFileSync(this.getASTCachePath(filePath), "utf-8"),
      );
      if (
        cached.version !== this.version ||
        cached.hash !== currentHash ||
        cached.node.file !== filePath ||
        Date.now() - cached.timestamp > MAX_AGE_MS
      ) {
        return null;
      }
      return this.normalizeCachedNode(cached.node);
    } catch {
      return null;
    }
  }

  private normalizeCachedNode(node: any): DependencyNode {
    const ensureSet = (value: any): Set<string> => {
      if (value instanceof Set) return value;
      if (Array.isArray(value)) return new Set(value);
      return new Set<string>();
    };

    const ensureMap = (value: any): Map<string, any> => {
      if (value instanceof Map) return value;
      if (value && typeof value === "object")
        return new Map(Object.entries(value));
      return new Map();
    };

    const variableReferences = ensureSet(node.variableReferences);
    const functionCalls = ensureSet(node.functionCalls);
    const jsxElements = ensureSet(node.jsxElements);
    const cssClasses = ensureSet(node.cssClasses);

    const importDetails = node.importDetails
      ? new Map(
          Object.entries(node.importDetails).map(
            ([key, value]: [string, any]) => [
              key,
              {
                ...value,
                specifiers: ensureSet(value?.specifiers),
                bindings: value?.bindings ?? [],
                typeSpecifiers: ensureSet(value?.typeSpecifiers),
              },
            ],
          ),
        )
      : new Map();

    const exports = ensureMap(node.exports);
    const reExports = ensureMap(node.reExports);
    const functions = ensureMap(node.functions);
    const classes = ensureMap(node.classes);
    const variables = ensureMap(node.variables);
    const types = ensureMap(node.types);

    return {
      file: node.file || "",
      imports: Array.isArray(node.imports) ? node.imports : [],
      importDetails,
      dynamicImports: Array.isArray(node.dynamicImports)
        ? node.dynamicImports
        : [],
      exports,
      reExports,
      functions,
      classes,
      variables,
      types,
      variableReferences,
      functionCalls,
      jsxElements,
      cssClasses,
      starReExports: node.starReExports ?? [],
      assetReferences: ensureSet(node.assetReferences),
      hasDecorators: node.hasDecorators ?? false,
      isPartial: node.isPartial ?? false,
      isEntryPoint: false,
    };
  }

  saveCachedAST(filePath: string, node: DependencyNode, hash: string): void {
    const cached: CachedAST = {
      version: this.version,
      node,
      hash,
      timestamp: Date.now(),
    };
    try {
      fs.writeFileSync(
        this.getASTCachePath(filePath),
        JSON.stringify(cached, serializeCollections),
        "utf-8",
      );
    } catch {}
  }

  prune(activeFiles: Iterable<string>): void {
    try {
      const active = new Set<string>();
      for (const file of activeFiles) active.add(this.getASTCachePath(file));

      const entries: Array<{ path: string; mtime: number; size: number }> = [];
      for (const name of fs.readdirSync(this.astCacheDir)) {
        const entryPath = path.join(this.astCacheDir, name);
        if (!active.has(entryPath)) {
          fs.rmSync(entryPath, { force: true });
          continue;
        }
        const { mtimeMs, size } = fs.statSync(entryPath);
        entries.push({ path: entryPath, mtime: mtimeMs, size });
      }

      let total = entries.reduce((sum, entry) => sum + entry.size, 0);
      entries.sort((a, b) => a.mtime - b.mtime);
      for (const entry of entries) {
        if (total <= MAX_CACHE_BYTES) break;
        fs.rmSync(entry.path, { force: true });
        total -= entry.size;
      }
    } catch {}
  }

  clearASTCache(): void {
    try {
      const files = fs.readdirSync(this.astCacheDir);
      for (const file of files) {
        const filePath = path.join(this.astCacheDir, file);
        try {
          fs.unlinkSync(filePath);
        } catch {}
      }
    } catch {}
  }

  clearAll(): void {
    try {
      if (fs.existsSync(this.cacheFile)) {
        fs.unlinkSync(this.cacheFile);
      }
      this.clearASTCache();
    } catch {}
  }
}
