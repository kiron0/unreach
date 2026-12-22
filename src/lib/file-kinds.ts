import * as path from "path";

export const SCRIPT_EXTENSIONS = [
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
];
export const COMPONENT_EXTENSIONS = [
  ".vue",
  ".svelte",
  ".astro",
  ".mdx",
  ".md",
];
export const STYLE_EXTENSIONS = [".css", ".scss", ".sass", ".less", ".styl"];
export const IMAGE_EXTENSIONS = [
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".svg",
  ".webp",
  ".avif",
  ".ico",
];
export const FONT_EXTENSIONS = [".woff", ".woff2", ".ttf", ".eot", ".otf"];
export const MARKUP_EXTENSIONS = [
  ".html",
  ".htm",
  ".md",
  ".mdx",
  ".vue",
  ".svelte",
  ".astro",
  ".hbs",
  ".ejs",
  ".pug",
  ".liquid",
  ".php",
];

export const BUILD_DIRECTORIES = [
  "dist",
  "build",
  "out",
  "output",
  ".next",
  ".nuxt",
  ".output",
  ".svelte-kit",
  ".vercel",
  ".turbo",
  ".cache",
  "bundle",
  "compiled",
  "coverage",
  "reports",
];

export const ALWAYS_IGNORED = [
  "**/node_modules/**",
  "**/.git/**",
  "**/.svn/**",
  "**/.hg/**",
  "**/.unreach/**",
  "**/.vitepress/cache/**",
];

export const DEFAULT_TEST_PATTERNS = [
  "**/*.test.{ts,tsx,js,jsx}",
  "**/*.spec.{ts,tsx,js,jsx}",
  "**/*.{test,spec}.{mts,cts,mjs,cjs}",
  "**/__tests__/**",
  "**/__mocks__/**",
  "**/test/**",
  "**/tests/**",
];

export function toGlob(extensions: string[]): string {
  return `**/*.{${extensions.map((ext) => ext.slice(1)).join(",")}}`;
}

export function extensionOf(filePath: string): string {
  return path.extname(filePath.split(/[?#]/)[0]).toLowerCase();
}

export function isStyleFile(filePath: string): boolean {
  return STYLE_EXTENSIONS.includes(extensionOf(filePath));
}

export function isAssetFile(filePath: string): boolean {
  const ext = extensionOf(filePath);
  return IMAGE_EXTENSIONS.includes(ext) || FONT_EXTENSIONS.includes(ext);
}

export function isComponentFile(filePath: string): boolean {
  return COMPONENT_EXTENSIONS.includes(extensionOf(filePath));
}

export function isDeclarationFile(filePath: string): boolean {
  return /\.d\.[cm]?ts$/.test(filePath);
}

export function isToolConfigFile(filePath: string): boolean {
  const name = path.basename(filePath);
  return (
    /\.config\.[cm]?[jt]s$/.test(name) ||
    /^\.[\w-]+rc\.[cm]?[jt]s$/.test(name) ||
    /\/\.(?:vitepress|storybook)\//.test(filePath.replace(/\\/g, "/"))
  );
}
