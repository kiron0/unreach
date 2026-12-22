import { parse } from "@typescript-eslint/typescript-estree";
import * as fs from "fs";
import * as path from "path";
import ts from "typescript";
import type {
  DependencyNode,
  ImportBinding,
  ImportInfo,
} from "../types/index.js";
import { AnalysisCache } from "./cache.js";
import {
  splitComponentSource,
  templateIdentifiers,
} from "./component-source.js";
import {
  extensionOf,
  isAssetFile,
  isComponentFile,
  isStyleFile,
} from "./file-kinds.js";

type AstNode = any;

const SKIPPED_KEYS = new Set([
  "parent",
  "type",
  "loc",
  "range",
  "comments",
  "tokens",
]);
const CLASS_TOKEN = /^-?[_a-zA-Z][\w-]*$/;
const MAX_LITERAL_LENGTH = 2000;
const JSX_RUNTIME_NAMES = new Set(["React", "Preact", "h"]);

function createNode(filePath: string): DependencyNode {
  return {
    file: filePath,
    imports: [],
    importDetails: new Map(),
    dynamicImports: [],
    exports: new Map(),
    reExports: new Map(),
    functions: new Map(),
    classes: new Map(),
    variables: new Map(),
    types: new Map(),
    variableReferences: new Set(),
    functionCalls: new Set(),
    jsxElements: new Set(),
    cssClasses: new Set(),
    starReExports: [],
    assetReferences: new Set(),
    hasDecorators: false,
    isPartial: false,
    isEntryPoint: false,
  };
}

function nameOf(node: AstNode): string {
  return node.type === "Literal" ? String(node.value) : node.name;
}

function position(node: AstNode): { line?: number; column?: number } {
  const start = node?.loc?.start;
  return start ? { line: start.line, column: start.column + 1 } : {};
}

function visitChildren(node: AstNode, visit: (child: AstNode) => void): void {
  for (const key in node) {
    if (SKIPPED_KEYS.has(key)) continue;
    const child = node[key];
    if (Array.isArray(child)) {
      for (const item of child) {
        if (item && typeof item.type === "string") visit(item);
      }
    } else if (child && typeof child.type === "string") {
      visit(child);
    }
  }
}

function collectBindings(
  pattern: AstNode,
  found: AstNode[] = [],
  omittedByRest = false,
): Array<AstNode & { omittedByRest?: boolean }> {
  if (!pattern) return found;
  switch (pattern.type) {
    case "Identifier":
      if (omittedByRest) pattern.omittedByRest = true;
      found.push(pattern);
      break;
    case "ObjectPattern": {
      const hasRest = pattern.properties.some(
        (property: AstNode) => property.type === "RestElement",
      );
      for (const property of pattern.properties) {
        if (property.type === "RestElement") {
          collectBindings(property.argument, found);
        } else {
          collectBindings(property.value, found, hasRest);
        }
      }
      break;
    }
    case "ArrayPattern":
      for (const element of pattern.elements) collectBindings(element, found);
      break;
    case "AssignmentPattern":
      collectBindings(pattern.left, found, omittedByRest);
      break;
    case "RestElement":
      collectBindings(pattern.argument, found);
      break;
    case "TSParameterProperty":
      collectBindings(pattern.parameter, found);
      break;
  }
  return found;
}

function isPropertyName(node: AstNode): boolean {
  const parent = node.parent;
  if (!parent) return false;
  switch (parent.type) {
    case "MemberExpression":
      return parent.property === node && !parent.computed;
    case "Property":
      return parent.key === node && !parent.computed && !parent.shorthand;
    case "PropertyDefinition":
    case "AccessorProperty":
    case "MethodDefinition":
    case "TSAbstractMethodDefinition":
    case "TSAbstractPropertyDefinition":
    case "TSPropertySignature":
    case "TSMethodSignature":
      return parent.key === node && !parent.computed;
    case "TSEnumMember":
      return parent.id === node;
    case "TSQualifiedName":
      return parent.right === node;
    case "LabeledStatement":
    case "BreakStatement":
    case "ContinueStatement":
      return parent.label === node;
    case "MetaProperty":
    case "ImportAttribute":
    case "ImportSpecifier":
    case "ImportDefaultSpecifier":
    case "ImportNamespaceSpecifier":
    case "ExportAllDeclaration":
    case "JSXAttribute":
    case "TSNamespaceExportDeclaration":
      return true;
    default:
      return false;
  }
}

function isDeclarationName(node: AstNode): boolean {
  const parent = node.parent;
  if (!parent || parent.id !== node) return false;
  return [
    "FunctionDeclaration",
    "FunctionExpression",
    "TSDeclareFunction",
    "ClassDeclaration",
    "ClassExpression",
    "TSInterfaceDeclaration",
    "TSTypeAliasDeclaration",
    "TSEnumDeclaration",
    "TSModuleDeclaration",
    "TSImportEqualsDeclaration",
  ].includes(parent.type);
}

function isAmbient(node: AstNode): boolean {
  for (let current = node; current; current = current.parent) {
    if (current.declare || current.type === "TSModuleDeclaration") return true;
  }
  return false;
}

class ModuleReader {
  private readonly constants = new Map<string, string>();
  private readonly bindingNodes = new Set<AstNode>();
  private readonly styleImports = new Set<string>();

  constructor(
    private readonly node: DependencyNode,
    private readonly comments: AstNode[],
  ) {}

  read(ast: AstNode): void {
    const stack: AstNode[] = [ast];
    while (stack.length > 0) {
      const current = stack.pop();
      this.visit(current);
      const children: AstNode[] = [];
      visitChildren(current, (child) => {
        child.parent = current;
        children.push(child);
      });
      for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
    }
  }

  private visit(node: AstNode): void {
    switch (node.type) {
      case "ImportDeclaration":
        this.readImport(node);
        break;
      case "TSImportEqualsDeclaration":
        this.readImportEquals(node);
        break;
      case "TSImportType":
        this.readImportType(node);
        break;
      case "ImportExpression":
        this.readDynamicImport(node, node.source, "import");
        break;
      case "CallExpression":
        this.readCall(node);
        break;
      case "NewExpression":
        this.readUrlConstructor(node);
        break;
      case "ExportNamedDeclaration":
        this.readNamedExport(node);
        break;
      case "ExportDefaultDeclaration":
        this.readDefaultExport(node);
        break;
      case "ExportAllDeclaration":
        this.readExportAll(node);
        break;
      case "TSExportAssignment":
        this.addExport("default", "default", node, node.expression?.name);
        break;
      case "VariableDeclaration":
        this.readVariables(node);
        break;
      case "FunctionDeclaration":
      case "TSDeclareFunction":
        this.readFunction(node);
        break;
      case "ClassDeclaration":
        if (node.id) {
          this.node.classes.set(node.id.name, {
            name: node.id.name,
            ...position(node.id),
            isExported: this.isExported(node),
          });
        }
        break;
      case "TSInterfaceDeclaration":
        this.readType(node, "interface");
        break;
      case "TSTypeAliasDeclaration":
        this.readType(node, "type");
        break;
      case "TSEnumDeclaration":
        this.readType(node, "enum");
        break;
      case "CatchClause":
        this.markBindings(node.param);
        break;
      case "Decorator":
        this.node.hasDecorators = true;
        break;
      case "JSXOpeningElement":
        this.readJsxName(node.name);
        break;
      case "Literal":
        if (typeof node.value === "string") this.readText(node.value);
        break;
      case "JSXText":
        break;
      case "TemplateLiteral":
        this.readTemplateText(node);
        break;
      case "MemberExpression":
        this.readMember(node);
        break;
      case "Identifier":
        this.readIdentifier(node);
        break;
    }

    if (Array.isArray(node.params)) {
      for (const param of node.params) this.markBindings(param);
    }
  }

  private isExported(node: AstNode): boolean {
    return (
      node.parent?.type === "ExportNamedDeclaration" ||
      node.parent?.type === "ExportDefaultDeclaration"
    );
  }

  private markBindings(pattern: AstNode): AstNode[] {
    const bindings = collectBindings(pattern);
    for (const binding of bindings) this.bindingNodes.add(binding);
    return bindings;
  }

  private addImport(
    importPath: string,
    node: AstNode,
    details: Partial<ImportInfo> = {},
  ): void {
    this.node.imports.push(importPath);
    let info = this.node.importDetails.get(importPath);
    if (!info) {
      info = {
        path: importPath,
        specifiers: new Set(),
        isDefault: false,
        isNamespace: false,
        isTypeOnly: details.isTypeOnly ?? false,
        typeSpecifiers: new Set(),
        isDynamic: false,
        bindings: [],
        ...position(node),
      };
      this.node.importDetails.set(importPath, info);
    }
    for (const name of details.specifiers ?? []) info.specifiers.add(name);
    for (const name of details.typeSpecifiers ?? []) {
      info.typeSpecifiers.add(name);
    }
    info.bindings!.push(...(details.bindings ?? []));
    info.isDefault ||= details.isDefault ?? false;
    info.isNamespace ||= details.isNamespace ?? false;
    info.isDynamic ||= details.isDynamic ?? false;
    info.isTypeOnly &&= details.isTypeOnly ?? false;
  }

  private readImport(node: AstNode): void {
    const specifiers = new Set<string>();
    const typeSpecifiers = new Set<string>();
    const bindings: ImportBinding[] = [];
    let isDefault = false;
    let isNamespace = false;

    for (const specifier of node.specifiers) {
      const isType =
        node.importKind === "type" || specifier.importKind === "type";
      let imported: string;
      if (specifier.type === "ImportNamespaceSpecifier") {
        imported = "*";
        isNamespace = true;
      } else if (specifier.type === "ImportDefaultSpecifier") {
        imported = "default";
        isDefault = true;
      } else {
        imported = nameOf(specifier.imported);
        if (imported === "default") isDefault = true;
        else (isType ? typeSpecifiers : specifiers).add(imported);
      }
      if (isStyleFile(node.source.value)) {
        this.styleImports.add(specifier.local.name);
      }
      bindings.push({
        local: specifier.local.name,
        imported,
        isType,
        ...position(specifier),
      });
    }

    this.addImport(node.source.value, node, {
      specifiers,
      typeSpecifiers,
      bindings,
      isDefault,
      isNamespace,
      isTypeOnly: node.importKind === "type",
    });
  }

  private readImportEquals(node: AstNode): void {
    const source = node.moduleReference?.expression?.value;
    if (typeof source !== "string") return;
    this.addImport(source, node, {
      isNamespace: true,
      bindings: this.isExported(node)
        ? []
        : [
            {
              local: node.id.name,
              imported: "*",
              isType: node.importKind === "type",
              ...position(node.id),
            },
          ],
    });
  }

  private readImportType(node: AstNode): void {
    const source =
      node.source?.value ?? node.argument?.literal?.value ?? undefined;
    if (typeof source !== "string") return;
    this.addImport(source, node, { isDynamic: true, isTypeOnly: true });
  }

  private readDynamicImport(
    node: AstNode,
    argument: AstNode,
    kind: "import" | "require",
  ): void {
    const importPath = this.stringFrom(argument);
    if (!importPath) return;
    const isTemplateLiteral = argument.type === "TemplateLiteral";
    this.node.dynamicImports.push({
      path: importPath,
      type: kind,
      isConditional: this.isConditional(node),
      isTemplateLiteral,
      webpackChunkName: this.chunkName(node),
      ...position(node),
    });
    if (!importPath.includes("${")) {
      this.addImport(importPath, node, { isDynamic: true });
    }
  }

  private readCall(node: AstNode): void {
    const { callee } = node;
    const [first] = node.arguments;

    if (callee.type === "Identifier") {
      this.node.functionCalls.add(callee.name);
      if (callee.name === "require" && first) {
        this.readDynamicImport(node, first, "require");
      }
      return;
    }

    if (callee.type !== "MemberExpression") return;
    const property = callee.property;
    if (property?.type !== "Identifier") return;
    this.node.functionCalls.add(property.name);
    if (!first) return;

    const isImportMeta =
      callee.object.type === "MetaProperty" &&
      callee.object.meta?.name === "import";
    const isRequire =
      callee.object.type === "Identifier" && callee.object.name === "require";
    const isMock =
      callee.object.type === "Identifier" &&
      ["vi", "jest"].includes(callee.object.name) &&
      /^(?:un)?mock|^doMock|^importActual|^requireActual/.test(property.name);

    if (
      (isImportMeta && property.name === "resolve") ||
      (isRequire && property.name === "resolve") ||
      isMock
    ) {
      this.readDynamicImport(node, first, isRequire ? "require" : "import");
    } else if (isImportMeta && property.name.startsWith("glob")) {
      const patterns =
        first.type === "ArrayExpression" ? first.elements : [first];
      for (const pattern of patterns) this.readGlobImport(node, pattern);
    } else if (isRequire && property.name === "ensure") {
      for (const dependency of first.elements ?? []) {
        this.readDynamicImport(node, dependency, "require");
      }
    } else if (isRequire && property.name === "context") {
      const directory = this.stringFrom(first);
      if (directory) this.addGlobImport(node, `${directory}/**/*`, "require");
    }
  }

  private readGlobImport(node: AstNode, argument: AstNode): void {
    const pattern = this.stringFrom(argument);
    if (pattern && !pattern.startsWith("!")) {
      this.addGlobImport(node, pattern, "import");
    }
  }

  private addGlobImport(
    node: AstNode,
    pattern: string,
    type: "import" | "require",
  ): void {
    this.node.dynamicImports.push({
      path: pattern,
      type,
      isConditional: false,
      isTemplateLiteral: true,
      ...position(node),
    });
  }

  private readUrlConstructor(node: AstNode): void {
    const [target, base] = node.arguments;
    if (node.callee?.name !== "URL" || !base || !target) return;
    if (base.type !== "MemberExpression" || base.property?.name !== "url") {
      return;
    }
    const importPath = this.stringFrom(target);
    if (importPath?.startsWith(".")) {
      this.readDynamicImport(node, target, "import");
    }
  }

  private addExport(
    name: string,
    type: "named" | "default" | "namespace",
    node: AstNode,
    localName?: string,
  ): void {
    this.node.exports.set(name, {
      name,
      type,
      ...(localName ? { localName } : {}),
      ...position(node),
    });
  }

  private readNamedExport(node: AstNode): void {
    const source = node.source?.value;
    for (const specifier of node.specifiers) {
      const exported = nameOf(specifier.exported);
      const local = nameOf(specifier.local);
      this.addExport(
        exported,
        exported === "default" ? "default" : "named",
        specifier.exported,
        source ? undefined : local,
      );
      if (source) {
        this.node.reExports.set(exported, {
          sourceFile: source,
          exportedName: local,
        });
      } else {
        this.node.variableReferences.add(local);
      }
    }
    if (source) this.addImport(source, node);

    const { declaration } = node;
    if (!declaration) return;
    if (declaration.type === "VariableDeclaration") {
      for (const declarator of declaration.declarations) {
        for (const binding of collectBindings(declarator.id)) {
          this.addExport(binding.name, "named", binding, binding.name);
        }
      }
    } else if (declaration.id?.name) {
      this.addExport(
        declaration.id.name,
        "named",
        declaration.id,
        declaration.id.name,
      );
    }
  }

  private readDefaultExport(node: AstNode): void {
    const { declaration } = node;
    const localName = declaration.id?.name ?? declaration.name;
    this.addExport("default", "default", node, localName);
  }

  private readExportAll(node: AstNode): void {
    const source = node.source.value;
    this.addImport(source, node);
    if (node.exported) {
      const exported = nameOf(node.exported);
      this.addExport(exported, "namespace", node);
      this.node.reExports.set(exported, {
        sourceFile: source,
        exportedName: "*",
      });
    } else {
      this.node.starReExports!.push(source);
      this.addExport("*", "namespace", node);
    }
  }

  private readVariables(node: AstNode): void {
    const isExported = this.isExported(node);
    const isLoopBinding =
      ["ForInStatement", "ForOfStatement"].includes(node.parent?.type) &&
      node.parent.left === node;
    const isIgnored = isLoopBinding || isAmbient(node);

    for (const declarator of node.declarations) {
      for (const binding of this.markBindings(declarator.id)) {
        if (
          isIgnored ||
          binding.omittedByRest ||
          binding.name.startsWith("_")
        ) {
          continue;
        }
        this.node.variables.set(binding.name, {
          name: binding.name,
          ...position(binding),
          isExported:
            isExported ||
            (this.node.variables.get(binding.name)?.isExported ?? false),
        });
      }
      if (declarator.id.type === "Identifier" && node.kind === "const") {
        const value = this.constantFrom(declarator.init);
        if (value !== null) this.constants.set(declarator.id.name, value);
      }
    }
  }

  private readFunction(node: AstNode): void {
    if (!node.id || isAmbient(node)) return;
    const existing = this.node.functions.get(node.id.name);
    this.node.functions.set(node.id.name, {
      name: node.id.name,
      ...position(node.id),
      isExported: this.isExported(node) || (existing?.isExported ?? false),
    });
  }

  private readType(node: AstNode, kind: "interface" | "type" | "enum"): void {
    if (isAmbient(node)) return;
    this.node.types.set(node.id.name, {
      name: node.id.name,
      kind,
      ...position(node.id),
      isExported: this.isExported(node),
    });
  }

  private readJsxName(name: AstNode): void {
    let current = name;
    while (current.type === "JSXMemberExpression") {
      this.node.jsxElements.add(current.property.name);
      current = current.object;
    }
    if (current.type === "JSXIdentifier") {
      this.node.jsxElements.add(current.name);
      this.node.variableReferences.add(current.name);
    }
  }

  private readMember(node: AstNode): void {
    if (!this.styleImports.has(node.object.name)) return;
    const property = node.computed
      ? this.constantFrom(node.property)
      : node.property.name;
    this.node.cssClasses.add(property ?? "*");
  }

  private readText(text: string): void {
    if (text.length > MAX_LITERAL_LENGTH) return;
    for (const token of text.split(/\s+/)) {
      if (CLASS_TOKEN.test(token)) this.node.cssClasses.add(token);
      if (isAssetFile(token)) {
        this.node.assetReferences!.add(path.basename(token.split(/[?#]/)[0]));
      }
    }
  }

  private readTemplateText(node: AstNode): void {
    node.quasis.forEach((quasi: AstNode, index: number) => {
      const text = quasi.value.cooked ?? quasi.value.raw;
      this.readText(text);
      const prefix = text.match(/(?:^|\s)(-?[_a-zA-Z][\w-]*)$/)?.[1];
      if (prefix && index < node.expressions.length) {
        this.node.cssClasses.add(`${prefix}*`);
      }
    });
  }

  private readIdentifier(node: AstNode): void {
    if (
      this.bindingNodes.has(node) ||
      node.parent?.type === "ExportSpecifier" ||
      isPropertyName(node) ||
      isDeclarationName(node)
    ) {
      return;
    }
    this.node.variableReferences.add(node.name);
  }

  private constantFrom(node: AstNode): string | null {
    if (!node) return null;
    if (node.type === "Literal") {
      return typeof node.value === "string" ? node.value : null;
    }
    if (node.type === "TemplateLiteral") {
      let result = "";
      for (let i = 0; i < node.quasis.length; i++) {
        result += node.quasis[i].value.cooked ?? node.quasis[i].value.raw;
        if (i < node.expressions.length) {
          const value = this.constantFrom(node.expressions[i]);
          if (value === null) return null;
          result += value;
        }
      }
      return result;
    }
    if (node.type === "BinaryExpression" && node.operator === "+") {
      const left = this.constantFrom(node.left);
      const right = this.constantFrom(node.right);
      return left !== null && right !== null ? left + right : null;
    }
    if (node.type === "Identifier") {
      return this.constants.get(node.name) ?? null;
    }
    return null;
  }

  private stringFrom(node: AstNode): string | null {
    if (!node) return null;
    const constant = this.constantFrom(node);
    if (constant !== null) return constant;

    if (node.type === "TemplateLiteral") {
      let result = "";
      for (let i = 0; i < node.quasis.length; i++) {
        result += node.quasis[i].value.cooked ?? node.quasis[i].value.raw;
        if (i < node.expressions.length) {
          result += this.stringFrom(node.expressions[i]) ?? "${?}";
        }
      }
      return result;
    }
    if (node.type === "BinaryExpression" && node.operator === "+") {
      const left = this.stringFrom(node.left);
      const right = this.stringFrom(node.right);
      return left !== null && right !== null ? left + right : null;
    }
    if (
      node.type === "CallExpression" &&
      node.callee.type === "MemberExpression" &&
      node.callee.object.name === "path" &&
      ["join", "resolve"].includes(node.callee.property?.name)
    ) {
      const parts = node.arguments.map((argument: AstNode) =>
        this.stringFrom(argument),
      );
      return parts[0] === "__dirname" && !parts.includes(null)
        ? parts.join("/")
        : null;
    }
    if (node.type === "Identifier" && node.name === "__dirname") {
      return node.name;
    }
    return null;
  }

  private isConditional(node: AstNode): boolean {
    for (let current = node.parent; current; current = current.parent) {
      if (
        [
          "IfStatement",
          "ConditionalExpression",
          "LogicalExpression",
          "TryStatement",
        ].includes(current.type)
      ) {
        return true;
      }
    }
    return false;
  }

  private chunkName(node: AstNode): string | undefined {
    const [start, end] = node.range;
    for (const comment of this.comments) {
      if (comment.range[0] < start || comment.range[1] > end) continue;
      const match = comment.value.match(/webpackChunkName:\s*["']([^"']+)["']/);
      if (match) return match[1];
    }
    return undefined;
  }
}

export class ASTParser {
  private astCache: AnalysisCache | null;
  private readonly maxFileSize: number;
  private readonly failures: Array<{ file: string; error: Error }> = [];

  constructor(cache?: AnalysisCache, maxFileSize: number = 10 * 1024 * 1024) {
    this.astCache = cache ?? null;
    this.maxFileSize = maxFileSize;
  }

  setCache(cache: AnalysisCache | null): void {
    this.astCache = cache;
  }

  takeFailures(): Array<{ file: string; error: Error }> {
    return this.failures.splice(0);
  }

  parseFile(
    filePath: string,
    useCache: boolean = true,
    knownHash?: string,
  ): DependencyNode | null {
    const cache = useCache ? this.astCache : null;
    if (cache && knownHash) {
      const cached = cache.loadCachedAST(filePath, knownHash);
      if (cached) return cached;
    }

    const content = this.readFile(filePath);
    if (content === null) return null;

    const hash = cache ? cache.hashContent(content) : "";
    if (cache && hash !== knownHash) {
      const cached = cache.loadCachedAST(filePath, hash);
      if (cached) return cached;
    }

    const node = this.parseContent(filePath, content);
    if (cache && !node.isPartial) cache.saveCachedAST(filePath, node, hash);
    return node;
  }

  private parseContent(filePath: string, content: string): DependencyNode {
    const isComponent = isComponentFile(filePath);
    const source = isComponent
      ? splitComponentSource(filePath, content)
      : { script: content, template: "" };
    const node = createNode(filePath);

    try {
      const extension = extensionOf(filePath);
      const isTypeScript = [".ts", ".mts", ".cts"].includes(extension);
      const ast = parse(source.script, {
        loc: true,
        range: true,
        comment: true,
        jsx: !isTypeScript && !isComponent,
        filePath: isComponent ? `${filePath}.ts` : filePath,
      });
      new ModuleReader(node, ast.comments ?? []).read(ast);
    } catch (error) {
      this.failures.push({
        file: filePath,
        error: error instanceof Error ? error : new Error(String(error)),
      });
      return this.scanImportsOnly(filePath, source.script);
    }

    if (node.jsxElements.size > 0) {
      for (const name of JSX_RUNTIME_NAMES) node.variableReferences.add(name);
    }
    if (isComponent) {
      node.exports.set("default", { name: "default", type: "default" });
      for (const name of templateIdentifiers(source.template)) {
        node.variableReferences.add(name);
      }
      for (const token of source.template.split(/[\s"'`={}()<>,:;[\]]+/)) {
        if (CLASS_TOKEN.test(token)) node.cssClasses.add(token);
        if (isAssetFile(token)) {
          node.assetReferences!.add(path.basename(token.split(/[?#]/)[0]));
        }
      }
    }
    return node;
  }

  private scanImportsOnly(filePath: string, content: string): DependencyNode {
    const node = createNode(filePath);
    node.isPartial = true;
    const { importedFiles } = ts.preProcessFile(content, true, true);
    for (const { fileName } of importedFiles) {
      node.imports.push(fileName);
      node.importDetails.set(fileName, {
        path: fileName,
        specifiers: new Set(),
        typeSpecifiers: new Set(),
        isDefault: false,
        isNamespace: false,
        isTypeOnly: false,
        isDynamic: true,
        bindings: [],
      });
    }
    return node;
  }

  private readFile(filePath: string): string | null {
    try {
      const { size } = fs.statSync(filePath);
      if (size > this.maxFileSize) {
        const toMegabytes = (bytes: number) => (bytes / 1024 / 1024).toFixed(2);
        console.warn(
          `⚠️  Skipping large file: ${filePath} (${toMegabytes(size)}MB, limit: ${toMegabytes(this.maxFileSize)}MB)`,
        );
        return null;
      }
      return fs.readFileSync(filePath, "utf-8");
    } catch {
      return null;
    }
  }
}
