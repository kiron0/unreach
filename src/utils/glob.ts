const cache = new Map<string, RegExp>();

const ALWAYS_ESCAPE = /[.+^$()|[\]\\{}]/;

function translate(pattern: string, starCrossesSlash: boolean): string {
  let output = "";
  let braceDepth = 0;

  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];

    if (char === "*") {
      let end = i;
      while (pattern[end + 1] === "*") end++;
      const isGlobstar = end > i;
      const startsSegment = i === 0 || pattern[i - 1] === "/";

      if (isGlobstar && startsSegment && pattern[end + 1] === "/") {
        output += "(?:.*/)?";
        end++;
      } else {
        output += isGlobstar || starCrossesSlash ? ".*" : "[^/]*";
      }
      i = end;
    } else if (char === "?") {
      output += starCrossesSlash ? "." : "[^/]";
    } else if (char === "{" && pattern.indexOf("}", i) !== -1) {
      braceDepth++;
      output += "(?:";
    } else if (char === "}" && braceDepth > 0) {
      braceDepth--;
      output += ")";
    } else if (char === "," && braceDepth > 0) {
      output += "|";
    } else {
      output += ALWAYS_ESCAPE.test(char) ? `\\${char}` : char;
    }
  }

  while (braceDepth-- > 0) output += ")";
  return output;
}

function compile(pattern: string, starCrossesSlash: boolean): RegExp {
  const key = `${starCrossesSlash ? "name" : "path"}:${pattern}`;
  let regex = cache.get(key);
  if (!regex) {
    regex = new RegExp(`^${translate(pattern, starCrossesSlash)}$`, "i");
    cache.set(key, regex);
  }
  return regex;
}

export function matchesName(value: string, pattern: string): boolean {
  return compile(pattern, true).test(value);
}

export function matchesPath(value: string, pattern: string): boolean {
  return compile(pattern.replace(/^\.\//, ""), false).test(value);
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
