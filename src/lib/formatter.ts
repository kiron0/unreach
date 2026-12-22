import chalk from "chalk";
import type { ScanResult } from "../types/index.js";
import { OutputFormat } from "../utils/export.js";
import { createFileLink } from "../utils/file-link.js";
import {
  escapeCsv,
  escapeHtml,
  escapeMarkdown,
  escapeTsv,
  stripControlCharacters,
} from "../utils/sanitize.js";
import { REPORT_STYLES } from "./report-styles.js";

interface ReportItem {
  name: string;
  detail?: string;
  file?: string;
  line?: number;
  column?: number;
}

interface ReportSection {
  title: string;
  label: string;
  items: ReportItem[];
}

const TERMINAL_LIMIT = 20;

function toSections(result: ScanResult): ReportSection[] {
  return [
    {
      title: "Packages",
      label: "Package",
      items: result.unusedPackages.map((item) => ({
        name: item.name,
        detail: item.version,
      })),
    },
    {
      title: "Imports",
      label: "Import",
      items: result.unusedImports.map((item) => ({
        ...item,
        name: item.importName ?? item.importPath,
        detail: item.importName ? `from ${item.importPath}` : undefined,
      })),
    },
    {
      title: "Exports",
      label: "Export",
      items: result.unusedExports.map((item) => ({
        ...item,
        name: item.exportName,
        detail: item.localName,
      })),
    },
    {
      title: "Functions",
      label: "Function",
      items: result.unusedFunctions.map((item) => ({
        ...item,
        name: item.functionName,
      })),
    },
    {
      title: "Variables",
      label: "Variable",
      items: result.unusedVariables.map((item) => ({
        ...item,
        name: item.variableName,
      })),
    },
    {
      title: "Files",
      label: "File",
      items: result.unusedFiles.map((item) => ({ ...item, name: "" })),
    },
    {
      title: "Configs",
      label: "Config",
      items: result.unusedConfigs.map((item) => ({
        ...item,
        name: item.configKey,
      })),
    },
    {
      title: "Scripts",
      label: "Script",
      items: result.unusedScripts.map((item) => ({ name: item.scriptName })),
    },
    {
      title: "Types",
      label: "Type",
      items: result.unusedTypes.map((item) => ({
        ...item,
        name: item.typeName,
        detail: item.typeKind,
      })),
    },
    {
      title: "CSS classes",
      label: "CSS class",
      items: result.unusedCSSClasses.map((item) => ({
        ...item,
        name: `.${item.className}`,
      })),
    },
    {
      title: "Assets",
      label: "Asset",
      items: result.unusedAssets.map((item) => ({
        ...item,
        name: "",
        detail: item.assetType,
      })),
    },
  ];
}

function countItems(sections: ReportSection[]): number {
  return sections.reduce((total, { items }) => total + items.length, 0);
}

function describe(item: ReportItem): string {
  const detail = item.detail ? ` (${item.detail})` : "";
  return stripControlCharacters(`${item.name}${detail}`.trim());
}

function locate(item: ReportItem): string {
  return item.file ? createFileLink(item.file, item.line, item.column) : "";
}

export class ResultFormatter {
  format(
    result: ScanResult,
    format?: OutputFormat | OutputFormat[],
    groupBy?: "type" | "file",
  ): string {
    const formats = [format ?? []].flat();
    if (formats.length === 1) return this.formatForExport(result, formats[0]);
    return groupBy === "file"
      ? this.formatTextGroupedByFile(result)
      : this.formatText(result);
  }

  formatForExport(result: ScanResult, format: OutputFormat): string {
    switch (format) {
      case OutputFormat.Json:
        return JSON.stringify(result, null, 2);
      case OutputFormat.Csv:
        return this.formatDelimited(result, ",", escapeCsv);
      case OutputFormat.Tsv:
        return this.formatDelimited(result, "\t", escapeTsv);
      case OutputFormat.Md:
        return this.formatMarkdown(result);
      case OutputFormat.Html:
        return this.formatHtml(result);
      default:
        throw new Error(`Unsupported export format: ${String(format)}`);
    }
  }

  formatSummary(
    result: ScanResult,
    stats: {
      totalFiles: number;
      totalPackages: number;
      entryPoints: number;
    },
  ): string {
    const sections = toSections(result);
    const lines = [
      chalk.cyan.bold("\n📊 Summary Statistics"),
      chalk.gray("─".repeat(50)),
      `   ${chalk.bold("Files analyzed:")} ${chalk.white(stats.totalFiles)}`,
      `   ${chalk.bold("Packages analyzed:")} ${chalk.white(stats.totalPackages)}`,
      `   ${chalk.bold("Entry points:")} ${chalk.white(stats.entryPoints)}`,
      "",
      chalk.yellow.bold("Unused Items Breakdown:"),
    ];
    for (const { title, items } of sections) {
      if (items.length === 0) continue;
      lines.push(
        `   ${chalk.gray("•")} ${title.padEnd(15)} ${chalk.white.bold(items.length)}`,
      );
    }
    lines.push(
      "",
      `   ${chalk.bold("Total unused items:")} ${chalk.white.bold(countItems(sections))}`,
      "",
    );
    return lines.join("\n");
  }

  private formatVerdict(total: number): string {
    if (total === 0) return chalk.green("✓ No unused code found");
    return chalk.yellow(
      `Found ${total} unused ${total === 1 ? "item" : "items"}. Review each one before you remove it.`,
    );
  }

  private formatText(result: ScanResult): string {
    const sections = toSections(result);
    const lines: string[] = [];

    for (const { title, items } of sections) {
      if (items.length === 0) continue;
      const heading = title === "CSS classes" ? title : title.toLowerCase();
      lines.push(chalk.bold(`Unused ${heading}: ${items.length}`));

      const isUnlimited = ["Packages", "Configs", "Scripts"].includes(title);
      const visible = isUnlimited ? items : items.slice(0, TERMINAL_LIMIT);
      for (const item of visible) {
        const description = describe(item);
        const location = locate(item);
        const text =
          item.name === ""
            ? [location, description].filter(Boolean).join(" ")
            : [description, location && `[${location}]`]
                .filter(Boolean)
                .join(" ");
        lines.push(`  - ${text}`);
      }
      if (visible.length < items.length) {
        lines.push(`  ... and ${items.length - visible.length} more`);
      }
      lines.push("");
    }

    lines.push(this.formatVerdict(countItems(sections)));
    return lines.join("\n");
  }

  private formatTextGroupedByFile(result: ScanResult): string {
    const sections = toSections(result);
    const lines: string[] = [];
    const byFile = new Map<string, string[]>();

    for (const { title, label, items } of sections) {
      const ungrouped = items.filter((item) => !item.file);
      if (ungrouped.length > 0) {
        lines.push(
          chalk.bold(`Unused ${title.toLowerCase()}: ${ungrouped.length}`),
          ...ungrouped.map((item) => `  - ${describe(item)}`),
          "",
        );
      }
      for (const item of items) {
        if (!item.file) continue;
        const position = item.line
          ? chalk.gray(`:${item.line}${item.column ? `:${item.column}` : ""}`)
          : "";
        const text =
          label === "File"
            ? `    ${chalk.yellow("entire file")}`
            : `    ${chalk.yellow(label === "CSS class" ? label : label.toLowerCase())} ${chalk.white(describe(item))} ${position}`.trimEnd();
        const existing = byFile.get(item.file);
        if (existing) existing.push(text);
        else byFile.set(item.file, [text]);
      }
    }

    for (const file of [...byFile.keys()].sort()) {
      lines.push(
        chalk.cyan.bold(`  ${createFileLink(file)}`),
        ...byFile.get(file)!,
        "",
      );
    }
    lines.push(this.formatVerdict(countItems(sections)));
    return lines.join("\n");
  }

  private formatDelimited(
    result: ScanResult,
    delimiter: string,
    escape: (value: unknown) => string,
  ): string {
    const rows = toSections(result).flatMap(({ label, items }) =>
      items.map((item) => [
        label,
        escape(item.file),
        escape(label === "Package" ? item.name : describe(item)),
        item.line ?? "",
        item.column ?? "",
      ]),
    );
    return [["Type", "File", "Name", "Line", "Column"], ...rows]
      .map((row) => row.join(delimiter))
      .join("\n");
  }

  private formatMarkdown(result: ScanResult): string {
    const sections = toSections(result);
    const lines = [
      "# Unreach report",
      "",
      `Found ${countItems(sections)} unused items.`,
      "",
      "| Type | Count |",
      "| --- | ---: |",
      ...sections.map(({ title, items }) => `| ${title} | ${items.length} |`),
      "",
    ];

    for (const { title, items } of sections) {
      if (items.length === 0) continue;
      lines.push(`## Unused ${title}`, "");
      if (items.every((item) => describe(item) === "")) {
        for (const item of items) lines.push(`- ${escapeMarkdown(item.file)}`);
      } else if (items.some((item) => item.file)) {
        lines.push("| Name | File | Line |", "| --- | --- | ---: |");
        for (const item of items) {
          lines.push(
            `| ${escapeMarkdown(describe(item))} | ${escapeMarkdown(item.file)} | ${item.line ?? ""} |`,
          );
        }
      } else {
        for (const item of items) {
          lines.push(`- ${escapeMarkdown(describe(item))}`);
        }
      }
      lines.push("");
    }
    return lines.join("\n");
  }

  private formatHtml(result: ScanResult): string {
    const sections = toSections(result);
    const total = countItems(sections);
    const populated = sections.filter(({ items }) => items.length > 0);

    const summary = populated
      .map(
        ({ title, items }) =>
          `<li><a href="#${escapeHtml(title.toLowerCase().replace(" ", "-"))}"><span>${escapeHtml(title)}</span><span>${items.length}</span></a></li>`,
      )
      .join("\n        ");

    const tables = populated
      .map(({ title, items }) => {
        const hasFiles = items.some((item) => item.file);
        const hasNames = items.some((item) => describe(item) !== "");
        const rows = items
          .map(
            (item) =>
              `<tr>${hasNames ? `<td><code>${escapeHtml(describe(item))}</code></td>` : ""}${hasFiles ? `<td>${escapeHtml(item.file)}</td>${hasNames ? `<td>${escapeHtml(item.line)}</td>` : ""}` : ""}</tr>`,
          )
          .join("\n            ");
        return `
      <section id="${escapeHtml(title.toLowerCase().replace(" ", "-"))}">
        <h2>Unused ${escapeHtml(title === "CSS classes" ? title : title.toLowerCase())}</h2>
        <table>
          <thead><tr>${hasNames ? "<th>Name</th>" : ""}${hasFiles ? "<th>File</th>" : ""}${hasNames && hasFiles ? "<th>Line</th>" : ""}</tr></thead>
          <tbody>
            ${rows}
          </tbody>
        </table>
      </section>`;
      })
      .join("\n");

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light dark">
  <title>Unreach report</title>
  <style>${REPORT_STYLES}</style>
</head>
<body>
  <main>
    <h1>Unreach report</h1>
    <p>${total === 0 ? "No unused code found" : `${total} unused ${total === 1 ? "item" : "items"}. Review each one before you remove it.`}</p>
    <nav>
      <ul>
        ${summary}
      </ul>
    </nav>${tables}
  </main>
</body>
</html>`;
  }
}
