import { parseSync, visitorKeys } from "oxc-parser";

type AstNode = any;

interface Edit {
  start: number;
  end: number;
  text: string;
}

const ERASED_TYPES = new Set([
  "TSTypeAnnotation",
  "TSInterfaceDeclaration",
  "TSTypeAliasDeclaration",
  "TSTypeParameterInstantiation",
  "TSTypeParameterDeclaration",
]);
const INTEROP =
  'const __interop = (m) => (m && typeof m === "object" && "default" in m ? m.default : m);';

function nameOf(node: AstNode): string {
  return node.type === "Literal" ? JSON.stringify(node.value) : node.name;
}

function toRequire(node: AstNode): string {
  const source = `require(${JSON.stringify(node.source.value)})`;
  if (node.importKind === "type") return "";
  if (node.specifiers.length === 0) return `${source};`;
  const statements: string[] = [];
  const named: string[] = [];
  for (const specifier of node.specifiers) {
    const local = specifier.local.name;
    if (specifier.type === "ImportDefaultSpecifier") {
      statements.push(`const ${local} = __interop(${source});`);
    } else if (specifier.type === "ImportNamespaceSpecifier") {
      statements.push(`const ${local} = ${source};`);
    } else if (specifier.importKind !== "type") {
      named.push(`${nameOf(specifier.imported)}: ${local}`);
    }
  }
  if (named.length > 0) {
    statements.push(`const { ${named.join(", ")} } = ${source};`);
  }
  return statements.join(" ");
}

function collectEdits(node: AstNode, edits: Edit[]): void {
  const { type, start, end } = node;
  if (type === "ImportDeclaration") {
    edits.push({ start, end, text: toRequire(node) });
    return;
  }
  if (ERASED_TYPES.has(type)) {
    edits.push({ start, end, text: "" });
    return;
  }
  if (
    type === "TSAsExpression" ||
    type === "TSSatisfiesExpression" ||
    type === "TSNonNullExpression"
  ) {
    collectEdits(node.expression, edits);
    edits.push({ start: node.expression.end, end, text: "" });
    return;
  }
  if (type === "ExportDefaultDeclaration") {
    edits.push({
      start,
      end: node.declaration.start,
      text: "module.exports.default = ",
    });
  } else if (type === "ExportNamedDeclaration") {
    if (!node.declaration || node.exportKind === "type") {
      edits.push({ start, end, text: "" });
      return;
    }
    edits.push({ start, end: node.declaration.start, text: "" });
  }

  const keys = (visitorKeys as Record<string, readonly string[]>)[type] ?? [];
  for (const key of keys) {
    for (const child of [node[key] ?? []].flat()) {
      if (child) collectEdits(child, edits);
    }
  }
}

export function toCommonJs(fileName: string, source: string): string {
  const { program, errors } = parseSync(fileName, source, {
    astType: "ts",
    lang: fileName.endsWith(".ts") ? "ts" : "js",
  });
  if (errors.length > 0) throw new SyntaxError(errors[0].message);

  const isModule = program.body.some((statement) =>
    /^(?:Import|Export)/.test(statement.type),
  );
  const edits: Edit[] = [];
  collectEdits(program, edits);
  edits.sort((a, b) => a.start - b.start);

  let output = isModule ? INTEROP : "";
  let cursor = 0;
  for (const { start, end, text } of edits) {
    output += source.slice(cursor, start) + text;
    cursor = end;
  }
  return output + source.slice(cursor);
}
