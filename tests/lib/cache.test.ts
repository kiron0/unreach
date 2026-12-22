import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AnalysisCache, isSameStamp, stampOf } from "../../src/lib/cache.js";
import { parseFile } from "../../src/lib/parser.js";

describe("AnalysisCache", () => {
  let directory: string;
  let file: string;
  let cache: AnalysisCache;

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "unreach-cache-test-"));
    file = path.join(directory, "测试 [id].ts");
    fs.writeFileSync(
      file,
      'import a, { b } from "./x"; export const c = () => a(b); export * from "./y";',
    );
    cache = new AnalysisCache(directory);
  });

  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const save = () => {
    const node = parseFile(file).node!;
    cache.save([{ stamp: stampOf(file)!, node }]);
    return node;
  };

  it("returns a parsed file unchanged", () => {
    const node = save();
    expect(cache.load().get(file)?.node).toEqual(node);
  });

  it("is empty before the first save", () => {
    expect(cache.load().size).toBe(0);
    expect(fs.existsSync(path.join(directory, ".unreach"))).toBe(false);
  });

  it("keeps itself out of Git", () => {
    save();
    expect(
      fs.readFileSync(path.join(directory, ".unreach/.gitignore"), "utf-8"),
    ).toBe("*\n");
  });

  it("ignores a damaged file", () => {
    save();
    fs.writeFileSync(path.join(directory, ".unreach/cache.json"), "{ broken");
    expect(cache.load().size).toBe(0);
  });

  it("ignores a cache from another version or folder", () => {
    save();
    const target = path.join(directory, ".unreach/cache.json");
    const data = JSON.parse(fs.readFileSync(target, "utf-8"));
    for (const change of [{ version: "0" }, { root: "/elsewhere" }]) {
      fs.writeFileSync(target, JSON.stringify({ ...data, ...change }));
      expect(cache.load().size).toBe(0);
    }
  });

  it("does not throw when the folder cannot be written", () => {
    const blocked = new AnalysisCache(path.join(file, "nested"));
    expect(() => blocked.save([])).not.toThrow();
  });

  it("notices edits", () => {
    const before = stampOf(file)!;
    expect(isSameStamp(before, stampOf(file)!)).toBe(true);
    fs.writeFileSync(file, "export {};");
    expect(isSameStamp(before, stampOf(file)!)).toBe(false);
    expect(isSameStamp(undefined, before)).toBe(false);
    expect(stampOf(path.join(directory, "missing.ts"))).toBeNull();
  });
});
