import chalk from "chalk";
import type { Action, Confidence, ScanResult } from "../types/index.js";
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
  confidence?: Confidence;
  reason?: string;
  action?: Action;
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
        ...item,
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
      items: result.unusedScripts.map((item) => ({
        ...item,
        name: item.scriptName,
      })),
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

function selectSections(
  sections: ReportSection[],
  isReview: boolean,
): ReportSection[] {
  return sections
    .map((section) => ({
      ...section,
      items: section.items.filter(
        (item) => (item.confidence === "review") === isReview,
      ),
    }))
    .filter(({ items }) => items.length > 0);
}

function explain(item: ReportItem): string {
  if (item.action === "unexport" && item.confidence !== "review") {
    return "still used in its own file, so remove only the export";
  }
  return stripControlCharacters(item.reason ?? "");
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

  private formatVerdict(sure: number, unsure: number): string {
    if (sure + unsure === 0) return chalk.green("✓ No unused code found");
    const plural = (count: number) =>
      `${count} unused ${count === 1 ? "item" : "items"}`;
    if (sure === 0) return chalk.yellow(`Nothing certain. ${unsure} to check.`);
    return chalk.yellow(
      `Found ${plural(sure)}${unsure > 0 ? `, and ${unsure} more to check` : ""}.`,
    );
  }

  private formatLine(item: ReportItem): string {
    const description = describe(item);
    const location = locate(item);
    const text =
      item.name === ""
        ? [location, description].filter(Boolean).join(" ")
        : [description, location && `[${location}]`].filter(Boolean).join(" ");
    const note = explain(item);
    return `  - ${text}${note ? chalk.gray(`  ${note}`) : ""}`;
  }

  private formatSections(sections: ReportSection[]): string[] {
    const lines: string[] = [];
    for (const { title, items } of sections) {
      const heading = title === "CSS classes" ? title : title.toLowerCase();
      lines.push(chalk.bold(`Unused ${heading}: ${items.length}`));
      const isUnlimited = ["Packages", "Configs", "Scripts"].includes(title);
      const visible = isUnlimited ? items : items.slice(0, TERMINAL_LIMIT);
      lines.push(...visible.map((item) => this.formatLine(item)));
      if (visible.length < items.length) {
        lines.push(`  ... and ${items.length - visible.length} more`);
      }
      lines.push("");
    }
    return lines;
  }

  private formatReview(sections: ReportSection[]): string[] {
    const items = sections.flatMap(({ label, items: found }) =>
      found.map((item) => ({ label: label.toLowerCase(), item })),
    );
    if (items.length === 0) return [];
    const visible = items.slice(0, TERMINAL_LIMIT);
    return [
      chalk.bold(`Check before removing: ${items.length}`),
      ...visible.map(({ label, item }) =>
        this.formatLine(item).replace("  - ", `  - ${chalk.gray(label)} `),
      ),
      ...(visible.length < items.length
        ? [`  ... and ${items.length - visible.length} more`]
        : []),
      "",
    ];
  }

  private formatText(result: ScanResult): string {
    const sections = toSections(result);
    const sure = selectSections(sections, false);
    const unsure = selectSections(sections, true);
    return [
      ...this.formatSections(sure),
      ...this.formatReview(unsure),
      this.formatVerdict(countItems(sure), countItems(unsure)),
    ].join("\n");
  }

  private formatTextGroupedByFile(result: ScanResult): string {
    const sections = toSections(result);
    const sure = selectSections(sections, false);
    const unsure = selectSections(sections, true);
    const lines = this.formatSections(
      sure.filter(({ items }) => items.every((item) => !item.file)),
    );
    const byFile = new Map<string, string[]>();

    for (const { label, items } of sure) {
      for (const item of items) {
        if (!item.file) continue;
        const position = item.line
          ? chalk.gray(` :${item.line}${item.column ? `:${item.column}` : ""}`)
          : "";
        const note = explain(item);
        const text =
          label === "File"
            ? `    ${chalk.yellow("entire file")}`
            : `    ${chalk.yellow(label === "CSS class" ? label : label.toLowerCase())} ${chalk.white(describe(item))}${position}`;
        const existing = byFile.get(item.file) ?? [];
        existing.push(`${text}${note ? chalk.gray(`  ${note}`) : ""}`);
        byFile.set(item.file, existing);
      }
    }
    for (const file of [...byFile.keys()].sort()) {
      lines.push(
        chalk.cyan.bold(`  ${createFileLink(file)}`),
        ...byFile.get(file)!,
        "",
      );
    }
    lines.push(
      ...this.formatReview(unsure),
      this.formatVerdict(countItems(sure), countItems(unsure)),
    );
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
        item.confidence ?? "high",
        escape(explain(item)),
      ]),
    );
    return [
      ["Type", "File", "Name", "Line", "Column", "Confidence", "Reason"],
      ...rows,
    ]
      .map((row) => row.join(delimiter))
      .join("\n");
  }

  private formatMarkdown(result: ScanResult): string {
    const sections = toSections(result);
    const sure = selectSections(sections, false);
    const unsure = selectSections(sections, true);
    const lines = [
      "# Unreach report",
      "",
      `${countItems(sure)} unused items, and ${countItems(unsure)} to check before removing.`,
      "",
    ];
    const addTables = (list: ReportSection[], prefix: string) => {
      for (const { title, items } of list) {
        const hasNames = items.some((item) => describe(item) !== "");
        const hasFiles = items.some((item) => item.file);
        const hasNotes = items.some((item) => explain(item) !== "");
        const columns: Array<[string, (item: ReportItem) => string]> = [
          ...(hasNames ? [["Name", describe] as const] : []),
          ...(hasFiles
            ? [["File", (item: ReportItem) => item.file ?? ""] as const]
            : []),
          ...(hasNames && hasFiles
            ? [["Line", (item: ReportItem) => String(item.line ?? "")] as const]
            : []),
          ...(hasNotes ? [["Note", explain] as const] : []),
        ].map(([heading, read]) => [heading, read]);
        lines.push(
          `${prefix} ${title}`,
          "",
          `| ${columns.map(([heading]) => heading).join(" | ")} |`,
          `| ${columns.map(() => "---").join(" | ")} |`,
          ...items.map(
            (item) =>
              `| ${columns.map(([, read]) => escapeMarkdown(read(item))).join(" | ")} |`,
          ),
          "",
        );
      }
    };
    addTables(sure, "## Unused");
    if (unsure.length > 0) {
      lines.push("## Check before removing", "");
      addTables(unsure, "###");
    }
    return lines.join("\n");
  }

  private formatHtmlTable({ title, items }: ReportSection, level: 2 | 3) {
    const hasNames = items.some((item) => describe(item) !== "");
    const hasFiles = items.some((item) => item.file);
    const heading = title === "CSS classes" ? title : title.toLowerCase();
    const id = `${level === 3 ? "check-" : ""}${title.toLowerCase().replace(" ", "-")}`;
    const rows = items
      .map((item) => {
        const note = explain(item);
        const noteHtml = note ? `<small>${escapeHtml(note)}</small>` : "";
        const cells = [
          hasNames
            ? `<td><code>${escapeHtml(describe(item))}</code>${noteHtml}</td>`
            : "",
          hasFiles
            ? `<td>${escapeHtml(item.file)}${hasNames ? "" : noteHtml}</td>`
            : "",
          hasNames && hasFiles ? `<td>${escapeHtml(item.line)}</td>` : "",
        ];
        return `<tr>${cells.join("")}</tr>`;
      })
      .join("\n            ");
    const headings = [
      hasNames ? "<th>Name</th>" : "",
      hasFiles ? "<th>File</th>" : "",
      hasNames && hasFiles ? "<th>Line</th>" : "",
    ].join("");
    return `
      <section id="${escapeHtml(id)}">
        <h${level}>${level === 2 ? `Unused ${escapeHtml(heading)}` : escapeHtml(title)}</h${level}>
        <table>
          <thead><tr>${headings}</tr></thead>
          <tbody>
            ${rows}
          </tbody>
        </table>
      </section>`;
  }

  private formatHtml(result: ScanResult): string {
    const sections = toSections(result);
    const sure = selectSections(sections, false);
    const unsure = selectSections(sections, true);
    const total = countItems(sure);
    const toCheck = countItems(unsure);

    const links = sure.map(
      ({ title, items }) =>
        `<li><a href="#${escapeHtml(title.toLowerCase().replace(" ", "-"))}"><span>${escapeHtml(title)}</span><span>${items.length}</span></a></li>`,
    );
    if (toCheck > 0) {
      links.push(
        `<li><a href="#check"><span>To check</span><span>${toCheck}</span></a></li>`,
      );
    }
    const review =
      toCheck > 0
        ? `
      <h2 id="check">Check before removing</h2>${unsure.map((section) => this.formatHtmlTable(section, 3)).join("\n")}`
        : "";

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
    <p>${total + toCheck === 0 ? "No unused code found" : `${total} unused ${total === 1 ? "item" : "items"}, ${toCheck} to check`}</p>
    <nav>
      <ul>
        ${links.join("\n        ")}
      </ul>
    </nav>${sure.map((section) => this.formatHtmlTable(section, 2)).join("\n")}${review}
  </main>
</body>
</html>`;
  }
}
