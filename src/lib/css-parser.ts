import * as fs from "fs";
import * as path from "path";
import { isStyleFile } from "./file-kinds.js";

export interface StyleSheet {
  classes: Map<string, number>;
  applied: Set<string>;
  assets: Set<string>;
  packages: Set<string>;
}

function blankNonSelectors(css: string): string {
  const blank = (text: string) => text.replace(/[^\n]/g, " ");
  return css
    .replace(/\/\*[\s\S]*?\*\//g, blank)
    .replace(
      /(^|[^:"'(])\/\/[^\n]*/g,
      (text, lead) => lead + blank(text.slice(lead.length)),
    )
    .replace(/url\([^)]*\)/gi, blank)
    .replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, blank)
    .replace(/@(?:import|use|forward|charset|layer)\s[^;{]*;/g, blank);
}

export class CSSParser {
  static parseCSSFile(filePath: string): Set<string> {
    const sheet = this.readStyleSheet(filePath);
    return new Set([...sheet.classes.keys(), ...sheet.applied]);
  }

  static readStyleSheet(filePath: string): StyleSheet {
    try {
      return this.parse(fs.readFileSync(filePath, "utf-8"));
    } catch {
      return {
        classes: new Map(),
        applied: new Set(),
        assets: new Set(),
        packages: new Set(),
      };
    }
  }

  static parse(cssContent: string): StyleSheet {
    const classes = new Map<string, number>();
    const applied = new Set<string>();
    const assets = new Set<string>();
    const css = blankNonSelectors(cssContent);

    const usesBraces = css.includes("{");
    const opensRule = (index: number): boolean => {
      while (index < css.length && !/[{};]/.test(css[index])) index++;
      return css[index] === "{";
    };

    let line = 1;
    let cursor = 0;
    for (const match of css.matchAll(/\.(-?[a-zA-Z_][\w-]*)/g)) {
      const end = match.index + match[0].length;
      if (css.startsWith("#{", end)) continue;
      if (usesBraces && !opensRule(end)) continue;
      while (cursor < match.index) {
        if (css.charCodeAt(cursor) === 10) line++;
        cursor++;
      }
      if (!classes.has(match[1])) classes.set(match[1], line);
    }

    for (const match of css.matchAll(/@apply\s+([^;}]+)/g)) {
      for (const name of match[1].trim().split(/\s+/)) {
        if (name && !name.startsWith("!")) applied.add(name);
      }
    }
    for (const match of css.matchAll(/@extend\s+\.([\w-]+)/g)) {
      applied.add(match[1]);
    }

    for (const match of cssContent.matchAll(
      /url\(\s*["']?([^"')]+)["']?\s*\)/gi,
    )) {
      assets.add(path.basename(match[1].split(/[?#]/)[0]));
    }

    const packages = new Set<string>();
    for (const match of cssContent.matchAll(
      /@(?:import|plugin|use|forward|reference|config)\s+(?:url\()?\s*["']~?([^"'.\/][^"']*)["']/g,
    )) {
      if (!/^[a-z]+:/i.test(match[1])) packages.add(match[1]);
    }

    return { classes, applied, assets, packages };
  }

  static extractClasses(cssContent: string): Set<string> {
    const sheet = this.parse(cssContent);
    return new Set([...sheet.classes.keys(), ...sheet.applied]);
  }

  static isCSSFile(filePath: string): boolean {
    return isStyleFile(filePath);
  }
}
