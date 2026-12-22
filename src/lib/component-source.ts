import { extensionOf } from "./file-kinds.js";

export interface ComponentSource {
  script: string;
  template: string;
}

const SCRIPT_BLOCK = /<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi;
const FRONTMATTER = /^\s*---\r?\n([\s\S]*?)\r?\n---/;
const CODE_FENCE = /^[ \t]*(`{3,}|~{3,})[\s\S]*?^[ \t]*\1[^\n]*$/gm;
const MDX_STATEMENT =
  /^(?:import|export)\s[\s\S]*?(?:;[ \t]*$|["'][ \t]*$|\n\s*\n)/gm;

function blank(text: string): string {
  return text.replace(/[^\n]/g, " ");
}

function keepRanges(
  content: string,
  ranges: Array<[number, number]>,
): ComponentSource {
  let script = "";
  let template = "";
  let cursor = 0;

  for (const [start, end] of ranges.sort((a, b) => a[0] - b[0])) {
    if (start < cursor) continue;
    script += blank(content.slice(cursor, start)) + content.slice(start, end);
    template += content.slice(cursor, start) + blank(content.slice(start, end));
    cursor = end;
  }
  script += blank(content.slice(cursor));
  template += content.slice(cursor);
  return { script, template };
}

export function splitComponentSource(
  filePath: string,
  content: string,
): ComponentSource {
  const ext = extensionOf(filePath);
  if (ext === ".md" || ext === ".mdx") {
    content = content.replace(CODE_FENCE, blank);
  }
  const ranges: Array<[number, number]> = [];

  for (const match of content.matchAll(SCRIPT_BLOCK)) {
    const start = match.index + match[0].indexOf(">") + 1;
    ranges.push([start, start + match[1].length]);
  }

  if (ext === ".astro") {
    const match = content.match(FRONTMATTER);
    if (match) {
      const start = match[0].indexOf(match[1]);
      ranges.push([start, start + match[1].length]);
    }
  }

  if (ext === ".mdx") {
    for (const match of content.matchAll(MDX_STATEMENT)) {
      ranges.push([match.index, match.index + match[0].length]);
    }
  }

  return keepRanges(content, ranges);
}

export function templateIdentifiers(template: string): Set<string> {
  const names = new Set<string>();
  for (const [token] of template.matchAll(/[A-Za-z_$][\w$-]*/g)) {
    const parts = token.split("-").filter(Boolean);
    for (const part of parts) names.add(part);
    names.add(
      parts
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(""),
    );
  }
  return names;
}
