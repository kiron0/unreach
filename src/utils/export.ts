export enum OutputFormat {
  Json = "json",
  Csv = "csv",
  Tsv = "tsv",
  Md = "md",
  Html = "html",
}

export function parseCommaSeparated(value: string): string[] {
  return value
    .split(",")
    .map((e) => e.trim())
    .filter(Boolean);
}

const FORMATS = new Map<string, OutputFormat>([
  ["json", OutputFormat.Json],
  ["csv", OutputFormat.Csv],
  ["tsv", OutputFormat.Tsv],
  ["md", OutputFormat.Md],
  ["markdown", OutputFormat.Md],
  ["html", OutputFormat.Html],
]);

export function findUnknownFormats(value: string): string[] {
  return parseCommaSeparated(value).filter(
    (name) => !FORMATS.has(name.toLowerCase()),
  );
}

export function parseOutputFormat(
  value: true | string | undefined,
): OutputFormat | OutputFormat[] | undefined {
  if (value === undefined) return undefined;
  if (value === true) return OutputFormat.Json;

  const formats = parseCommaSeparated(value)
    .map((name) => FORMATS.get(name.toLowerCase()))
    .filter((format): format is OutputFormat => format !== undefined);

  return formats.length > 0
    ? formats.length === 1
      ? formats[0]
      : formats
    : undefined;
}

export function getFormatExtension(format: OutputFormat): string {
  switch (format) {
    case OutputFormat.Json:
      return "json";
    case OutputFormat.Csv:
      return "csv";
    case OutputFormat.Tsv:
      return "tsv";
    case OutputFormat.Md:
      return "md";
    case OutputFormat.Html:
      return "html";
  }
}
