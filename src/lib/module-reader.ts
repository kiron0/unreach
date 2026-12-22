import { visitorKeys } from "oxc-parser";
import type {
  DependencyNode,
  ImportBinding,
  ImportInfo,
  SymbolKind,
} from "../types/index.js";
import { isStyleFile } from "./file-kinds.js";
import {
  resolveReferences,
  Scope,
  type Binding,
  type BindingKind,
  type Reference,
} from "./scope.js";

type AstNode = any;

export const ANONYMOUS_DEFAULT = "*default*";
export const EVERYTHING = "*";

const MAX_LITERAL_LENGTH = 2000;
const MAX_TOKEN_LENGTH = 160;
const FUNCTION_TYPES = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
]);
const BLOCK_TYPES = new Set([
  "BlockStatement",
  "ForStatement",
  "ForInStatement",
  "ForOfStatement",
  "SwitchStatement",
  "CatchClause",
  "StaticBlock",
  "TSModuleBlock",
]);
const TYPE_WRAPPERS = new Set([
  "AwaitExpression",
  "ParenthesizedExpression",
  "TSAsExpression",
  "TSNonNullExpression",
  "TSSatisfiesExpression",
]);
const RUNNING_STATEMENTS = new Set([
  "ExpressionStatement",
  "IfStatement",
  "ForStatement",
  "ForInStatement",
  "ForOfStatement",
  "WhileStatement",
  "TryStatement",
]);
const COMPONENT_METADATA = new Set([
  "displayName",
  "propTypes",
  "defaultProps",
]);
const LAZY_WRAPPER = /^(?:lazy|dynamic|loadable|defineAsyncComponent)$/;
const MOCK_METHOD =
  /^(?:un)?mock$|^do(?:un)?mock$|^importActual$|^requireActual$/i;

interface Frame {
  node: AstNode;
  scope: Scope;
  isAmbient: boolean;
}

interface PendingDynamicImport {
  info: ImportInfo;
  binding: Binding;
}

function nameOf(node: AstNode): string {
  return node.type === "Literal" ? String(node.value) : node.name;
}

function forEachBinding(
  pattern: AstNode,
  visit: (identifier: AstNode, isOmitted: boolean) => void,
  isOmitted = false,
): void {
  switch (pattern?.type) {
    case "Identifier":
      visit(pattern, isOmitted);
      break;
    case "ObjectPattern": {
      const hasRest = pattern.properties.some(
        (property: AstNode) => property.type === "RestElement",
      );
      for (const property of pattern.properties) {
        if (property.type === "RestElement") {
          forEachBinding(property.argument, visit);
        } else {
          forEachBinding(property.value, visit, hasRest);
        }
      }
      break;
    }
    case "ArrayPattern":
      for (const element of pattern.elements) forEachBinding(element, visit);
      break;
    case "AssignmentPattern":
      forEachBinding(pattern.left, visit, isOmitted);
      break;
    case "RestElement":
      forEachBinding(pattern.argument, visit);
      break;
    case "TSParameterProperty":
      forEachBinding(pattern.parameter, visit);
      break;
  }
}

function pickedNames(pattern: AstNode): string[] | null {
  const names: string[] = [];
  for (const property of pattern.properties) {
    if (property.type === "RestElement" || property.computed) return null;
    names.push(nameOf(property.key));
  }
  return names;
}

function isNameOnly(node: AstNode): boolean {
  const { parent } = node;
  switch (parent?.type) {
    case "MemberExpression":
      return parent.property === node && !parent.computed;
    case "Property":
      return parent.key === node && !parent.computed && !parent.shorthand;
    case "PropertyDefinition":
    case "AccessorProperty":
    case "MethodDefinition":
    case "TSAbstractMethodDefinition":
    case "TSAbstractPropertyDefinition":
    case "TSAbstractAccessorProperty":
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
    case "TSTypeParameter":
      return parent.name === node;
    case "TSMappedType":
      return parent.key === node;
    case "TSTypePredicate":
      return parent.parameterName === node;
    case "TSNamedTupleMember":
      return parent.label === node;
    case "MetaProperty":
    case "ImportAttribute":
    case "ImportSpecifier":
    case "ImportDefaultSpecifier":
    case "ImportNamespaceSpecifier":
    case "ExportSpecifier":
    case "ExportAllDeclaration":
    case "ExportDefaultDeclaration":
    case "TSNamespaceExportDeclaration":
      return true;
    case "FunctionDeclaration":
    case "FunctionExpression":
    case "TSDeclareFunction":
    case "ClassDeclaration":
    case "ClassExpression":
    case "TSInterfaceDeclaration":
    case "TSTypeAliasDeclaration":
    case "TSEnumDeclaration":
    case "TSModuleDeclaration":
    case "TSImportEqualsDeclaration":
      return parent.id === node;
    default:
      return false;
  }
}

export class ModuleReader {
  private readonly constants = new Map<string, string>();
  private readonly declared = new Set<AstNode>();
  private readonly references: Reference[] = [];
  private readonly pendingImports: PendingDynamicImport[] = [];
  private readonly styleImports = new Set<string>();
  private readonly lineStarts: number[] = [0];
  private readonly publicComments: AstNode[];
  private readonly root = new Scope(null, true);
  private readonly bindingsByImport = new Map<ImportBinding, Binding>();
  private readonly nestedScopes: Scope[] = [];

  constructor(
    private readonly node: DependencyNode,
    private readonly source: string,
    comments: AstNode[],
  ) {
    for (
      let index = source.indexOf("\n");
      index !== -1;
      index = source.indexOf("\n", index + 1)
    ) {
      this.lineStarts.push(index + 1);
    }
    this.publicComments = comments.filter(
      (comment) =>
        comment.type === "Block" && /@(?:public|api)\b/.test(comment.value),
    );
  }

  read(program: AstNode): void {
    this.node.hasShebang = Boolean(program.hashbang);
    const stack: Frame[] = [
      { node: program, scope: this.root, isAmbient: false },
    ];

    while (stack.length > 0) {
      const frame = stack.pop()!;
      const { node } = frame;
      const scope = this.scopeFor(frame);
      const isAmbient =
        frame.isAmbient ||
        node.declare === true ||
        node.type === "TSModuleDeclaration";
      this.visit(node, scope, frame.scope, isAmbient);

      const keys: readonly string[] =
        (visitorKeys as Record<string, readonly string[]>)[node.type] ?? [];
      for (let i = keys.length - 1; i >= 0; i--) {
        const child = node[keys[i]];
        if (!child) continue;
        if (Array.isArray(child)) {
          for (let j = child.length - 1; j >= 0; j--) {
            const item = child[j];
            if (!item) continue;
            item.parent = node;
            stack.push({ node: item, scope, isAmbient });
          }
        } else {
          child.parent = node;
          stack.push({ node: child, scope, isAmbient });
        }
      }
    }
    this.finish();
  }

  markUsedByTemplate(names: Iterable<string>): void {
    const uses = this.usesOf("");
    for (const name of names) {
      const binding = this.root.names.get(name);
      if (!binding) continue;
      binding.readCount++;
      uses.push([name, EVERYTHING]);
    }
    this.publishBindings();
  }

  private scopeFor(frame: Frame): Scope {
    const { node, scope } = frame;
    const { type } = node;
    let created: Scope | null = null;

    if (FUNCTION_TYPES.has(type)) {
      created = new Scope(scope, true, this.ownerOf(frame));
    } else if (
      type === "ClassDeclaration" ||
      type === "ClassExpression" ||
      type === "TSInterfaceDeclaration" ||
      type === "TSTypeAliasDeclaration" ||
      type === "TSEnumDeclaration"
    ) {
      created = new Scope(scope, false, this.ownerOf(frame));
    } else if (BLOCK_TYPES.has(type)) {
      created = new Scope(scope, type === "TSModuleBlock");
    } else if (node.typeParameters?.type === "TSTypeParameterDeclaration") {
      created = new Scope(scope, false);
    }
    if (!created) return scope;

    for (const parameter of node.typeParameters?.params ?? []) {
      if (parameter?.type !== "TSTypeParameter") continue;
      const name = parameter.name?.name ?? parameter.name;
      created.declare(name, "parameter", parameter.start);
    }
    this.nestedScopes.push(created);
    return created;
  }

  private ownerOf({ node, scope, isAmbient }: Frame): Binding | null {
    const { parent } = node;
    const isIgnored = isAmbient || node.declare === true;
    if (parent?.type === "ExportDefaultDeclaration") {
      return scope.declare(
        node.id?.name ?? ANONYMOUS_DEFAULT,
        this.kindOf(node),
        node.start,
        { isExported: true, isIgnored },
      );
    }
    if (node.id?.name && !node.type.endsWith("Expression")) {
      return scope.declare(node.id.name, this.kindOf(node), node.id.start, {
        isExported: parent?.type === "ExportNamedDeclaration",
        isIgnored,
      });
    }
    if (
      parent?.type === "VariableDeclarator" &&
      parent.init === node &&
      parent.id.type === "Identifier" &&
      parent.parent?.kind === "const"
    ) {
      return scope.names.get(parent.id.name) ?? null;
    }
    return null;
  }

  private kindOf(node: AstNode): SymbolKind {
    switch (node.type) {
      case "ClassDeclaration":
      case "ClassExpression":
        return "class";
      case "TSInterfaceDeclaration":
        return "interface";
      case "TSTypeAliasDeclaration":
        return "type";
      case "TSEnumDeclaration":
        return "enum";
      default:
        return "function";
    }
  }

  private visit(
    node: AstNode,
    scope: Scope,
    outerScope: Scope,
    isAmbient: boolean,
  ): void {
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
        this.readDynamicImport(node, node.source, scope);
        break;
      case "CallExpression":
        this.readCall(node, scope);
        break;
      case "NewExpression":
        this.readConstructor(node, scope);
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
        this.readVariables(node, scope, isAmbient);
        break;
      case "TSDeclareFunction":
      case "TSModuleDeclaration":
        if (node.id?.type === "Identifier") {
          outerScope.declare(
            node.id.name,
            node.type === "TSDeclareFunction" ? "function" : "namespace",
            node.id.start,
            {
              isExported: node.parent?.type === "ExportNamedDeclaration",
              isIgnored: true,
            },
          );
        }
        break;
      case "FunctionExpression":
      case "ClassExpression":
        if (node.id) scope.declare(node.id.name, "parameter", node.id.start);
        break;
      case "CatchClause":
        this.declarePattern(node.param, scope, "parameter");
        break;
      case "Decorator":
        this.node.hasDecorators = true;
        break;
      case "Program":
        this.node.hasSideEffects = node.body.some(
          (statement: AstNode) =>
            RUNNING_STATEMENTS.has(statement.type) && !statement.directive,
        );
        break;
      case "JSXOpeningElement":
        this.readJsxName(node.name, scope);
        break;
      case "Literal":
        if (
          typeof node.value === "string" &&
          !/^(?:Import|Export)/.test(node.parent?.type)
        ) {
          this.readText(node.value);
        }
        break;
      case "TemplateLiteral":
        this.readTemplateText(node);
        break;
      case "MemberExpression":
        this.readMember(node);
        break;
      case "Identifier":
        this.readIdentifier(node, scope);
        break;
    }

    if (Array.isArray(node.params) && !node.type.startsWith("TSTypeParam")) {
      for (const parameter of node.params) {
        this.declarePattern(parameter, scope, "parameter");
      }
    }
    if (node.importInfo) {
      const info: ImportInfo = node.importInfo;
      info.dynamicNames.push(
        ...this.namesFromPattern(node.params[0], info, scope),
      );
    }
  }

  private position(start: number): { line: number; column: number } {
    let low = 0;
    let high = this.lineStarts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.lineStarts[middle] <= start) low = middle;
      else high = middle - 1;
    }
    return { line: low + 1, column: start - this.lineStarts[low] + 1 };
  }

  private declarePattern(
    pattern: AstNode,
    scope: Scope,
    kind: BindingKind,
    options: { isExported?: boolean; isIgnored?: boolean } = {},
  ): void {
    forEachBinding(pattern, (identifier, isOmitted) => {
      this.declared.add(identifier);
      scope.declare(identifier.name, kind, identifier.start, {
        ...options,
        isIgnored:
          options.isIgnored || isOmitted || identifier.name.startsWith("_"),
      });
    });
  }

  private addImport(
    importPath: string,
    node: AstNode,
    isTypeOnly = false,
  ): ImportInfo {
    let info = this.node.importDetails.get(importPath);
    if (!info) {
      this.node.imports.push(importPath);
      info = {
        path: importPath,
        isTypeOnly,
        bindings: [],
        dynamicNames: [],
        ...this.position(node.start),
      };
      this.node.importDetails.set(importPath, info);
    }
    info.isTypeOnly &&= isTypeOnly;
    return info;
  }

  private addBinding(
    info: ImportInfo,
    local: AstNode,
    imported: string,
    start: number,
  ): void {
    const binding = this.root.declare(local.name, "import", start);
    const entry: ImportBinding = {
      local: local.name,
      imported,
      isUsed: false,
      ...this.position(start),
    };
    info.bindings.push(entry);
    this.bindingsByImport.set(entry, binding);
  }

  private readImport(node: AstNode): void {
    const importPath = node.source.value;
    const info = this.addImport(importPath, node, node.importKind === "type");
    for (const specifier of node.specifiers) {
      const imported =
        specifier.type === "ImportNamespaceSpecifier"
          ? EVERYTHING
          : specifier.type === "ImportDefaultSpecifier"
            ? "default"
            : nameOf(specifier.imported);
      if (isStyleFile(importPath)) this.styleImports.add(specifier.local.name);
      this.addBinding(info, specifier.local, imported, specifier.start);
    }
  }

  private readImportEquals(node: AstNode): void {
    const importPath = node.moduleReference?.expression?.value;
    if (typeof importPath !== "string") {
      this.root.declare(node.id.name, "namespace", node.id.start);
      return;
    }
    const info = this.addImport(importPath, node, node.importKind === "type");
    this.addBinding(info, node.id, EVERYTHING, node.id.start);
  }

  private readImportType(node: AstNode): void {
    const importPath = node.source?.value ?? node.argument?.literal?.value;
    if (typeof importPath !== "string") return;
    let qualifier = node.qualifier;
    while (qualifier?.type === "TSQualifiedName") qualifier = qualifier.left;
    this.addImport(importPath, node, true).dynamicNames.push(
      qualifier?.name ?? EVERYTHING,
    );
  }

  private readDynamicImport(
    node: AstNode,
    argument: AstNode,
    scope: Scope,
  ): void {
    const importPath = this.stringFrom(argument);
    if (importPath === null) {
      this.node.hasOpaqueImport = true;
      return;
    }
    if (importPath.includes("${") || importPath.startsWith("__dirname")) {
      this.node.importPatterns.push(importPath);
      return;
    }
    const info = this.addImport(importPath, node);
    info.dynamicNames.push(...this.namesTakenFrom(node, info, scope));
  }

  private namesTakenFrom(
    node: AstNode,
    info: ImportInfo,
    scope: Scope,
  ): string[] {
    let current = node;
    while (TYPE_WRAPPERS.has(current.parent?.type)) current = current.parent;
    const { parent } = current;

    if (parent?.type === "ExpressionStatement") return [];
    if (parent?.type === "ArrowFunctionExpression") {
      const wrapper = parent.parent?.callee;
      const name = wrapper?.property?.name ?? wrapper?.name ?? "";
      return LAZY_WRAPPER.test(name) ? ["default"] : [EVERYTHING];
    }
    if (parent?.type === "VariableDeclarator" && parent.init === current) {
      const isExported =
        parent.parent.parent?.type === "ExportNamedDeclaration";
      if (isExported) return [EVERYTHING];
      return this.namesFromPattern(parent.id, info, scope);
    }
    if (parent?.type !== "MemberExpression" || parent.object !== current) {
      return [EVERYTHING];
    }
    if (parent.property.name !== "then" || parent.computed) {
      return parent.computed ? [EVERYTHING] : [parent.property.name];
    }
    const callback = parent.parent?.arguments?.[0];
    if (!FUNCTION_TYPES.has(callback?.type)) return [EVERYTHING];
    if (callback.params.length === 0) return [];
    callback.importInfo = info;
    return [];
  }

  private namesFromPattern(
    pattern: AstNode,
    info: ImportInfo,
    scope: Scope,
  ): string[] {
    if (pattern.type === "ObjectPattern") {
      return pickedNames(pattern) ?? [EVERYTHING];
    }
    if (pattern.type !== "Identifier") return [EVERYTHING];
    let binding: Binding | undefined;
    for (
      let current: Scope | null = scope;
      current && !binding;
      current = current.parent
    ) {
      binding = current.names.get(pattern.name);
    }
    if (!binding) return [EVERYTHING];
    binding.members ??= new Set();
    this.pendingImports.push({ info, binding });
    return [];
  }

  private readCall(node: AstNode, scope: Scope): void {
    const { callee } = node;
    const [first] = node.arguments;

    if (callee.type === "Identifier") {
      if (callee.name === "require" && first) {
        this.readDynamicImport(node, first, scope);
      }
      return;
    }
    if (callee.type !== "MemberExpression" || !first) return;

    const method = callee.property?.name;
    const { object } = callee;
    const isImportMeta = object.type === "MetaProperty";
    const isRequire = object.type === "Identifier" && object.name === "require";
    const isMock =
      object.type === "Identifier" &&
      (object.name === "vi" || object.name === "jest") &&
      MOCK_METHOD.test(method);

    if (((isImportMeta || isRequire) && method === "resolve") || isMock) {
      const importPath = this.stringFrom(first);
      if (importPath) {
        this.addImport(importPath, node).dynamicNames.push(EVERYTHING);
      }
    } else if (isImportMeta && method?.startsWith("glob")) {
      const patterns =
        first.type === "ArrayExpression" ? first.elements : [first];
      for (const pattern of patterns) {
        const text = this.stringFrom(pattern);
        if (text && !text.startsWith("!")) this.node.importPatterns.push(text);
      }
    } else if (isRequire && method === "context") {
      const directory = this.stringFrom(first);
      if (directory) this.node.importPatterns.push(`${directory}/**/*`);
    }
  }

  private readConstructor(node: AstNode, scope: Scope): void {
    const [target, base] = node.arguments;
    if (!target) return;
    const isModuleUrl =
      node.callee.name === "URL" &&
      base?.type === "MemberExpression" &&
      base.object?.type === "MetaProperty";
    const isWorker = /^(?:Shared)?Worker$/.test(node.callee.name ?? "");
    if (!isModuleUrl && !isWorker) return;
    const importPath = this.stringFrom(target);
    if (importPath?.startsWith(".")) {
      this.addImport(importPath, node).dynamicNames.push(EVERYTHING);
    } else if (
      importPath === null &&
      isWorker &&
      target.type !== "NewExpression"
    ) {
      this.readDynamicImport(node, target, scope);
    }
  }

  private isPublic(node: AstNode): boolean {
    return this.publicComments.some(
      (comment) =>
        comment.end <= node.start &&
        this.source.slice(comment.end, node.start).trim() === "",
    );
  }

  private addExport(
    name: string,
    type: "named" | "default" | "namespace",
    node: AstNode,
    symbol?: string,
    isPublic = false,
  ): void {
    this.node.exports.set(name, {
      name,
      type,
      ...(symbol ? { symbol } : {}),
      ...(isPublic ? { isPublic } : {}),
      ...this.position(node.start),
    });
  }

  private readNamedExport(node: AstNode): void {
    const source = node.source?.value;
    const isPublic = this.isPublic(node);
    if (source) this.addImport(source, node, node.exportKind === "type");

    for (const specifier of node.specifiers) {
      const exported = nameOf(specifier.exported);
      const local = nameOf(specifier.local);
      this.addExport(
        exported,
        exported === "default" ? "default" : "named",
        specifier.exported,
        source ? undefined : local,
        isPublic,
      );
      if (source) {
        this.node.reExports.set(exported, {
          sourceFile: source,
          exportedName: local,
        });
      }
    }

    const { declaration } = node;
    if (!declaration) return;
    if (declaration.type === "VariableDeclaration") {
      for (const declarator of declaration.declarations) {
        forEachBinding(declarator.id, (identifier) => {
          this.addExport(
            identifier.name,
            "named",
            identifier,
            identifier.name,
            isPublic,
          );
        });
      }
    } else if (declaration.id?.name) {
      const { name } = declaration.id;
      this.addExport(name, "named", declaration.id, name, isPublic);
    }
  }

  private readDefaultExport(node: AstNode): void {
    const { declaration } = node;
    const isDeclaration =
      FUNCTION_TYPES.has(declaration.type) ||
      /^(?:Class|TSInterface)/.test(declaration.type);
    const symbol =
      declaration.type === "Identifier"
        ? declaration.name
        : isDeclaration
          ? (declaration.id?.name ?? ANONYMOUS_DEFAULT)
          : undefined;
    this.addExport("default", "default", node, symbol, this.isPublic(node));
  }

  private readExportAll(node: AstNode): void {
    const source = node.source.value;
    this.addImport(source, node, node.exportKind === "type");
    if (!node.exported) {
      this.node.starReExports.push(source);
      return;
    }
    const exported = nameOf(node.exported);
    this.addExport(exported, "namespace", node);
    this.node.reExports.set(exported, {
      sourceFile: source,
      exportedName: EVERYTHING,
    });
  }

  private readVariables(node: AstNode, scope: Scope, isAmbient: boolean): void {
    const { parent } = node;
    const isLoop =
      (parent?.type === "ForInStatement" ||
        parent?.type === "ForOfStatement") &&
      parent.left === node;
    const target = node.kind === "var" ? scope.functionScope : scope;

    for (const declarator of node.declarations) {
      this.declarePattern(declarator.id, target, "variable", {
        isExported: parent?.type === "ExportNamedDeclaration",
        isIgnored: isLoop || isAmbient || node.kind.endsWith("using"),
      });
      if (node.kind === "const" && declarator.id.type === "Identifier") {
        const value = this.constantFrom(declarator.init);
        if (value !== null) this.constants.set(declarator.id.name, value);
      }
    }
  }

  private readJsxName(name: AstNode, scope: Scope): void {
    let current = name;
    let member = EVERYTHING;
    while (current.type === "JSXMemberExpression") {
      member = current.property.name;
      current = current.object;
    }
    const isIntrinsic = current === name && /^[a-z]/.test(current.name ?? "");
    if (current.type === "JSXIdentifier" && !isIntrinsic) {
      this.references.push({ name: current.name, scope, member });
    }
    for (const runtime of ["React", "Preact", "h"]) {
      const binding = this.root.names.get(runtime);
      if (binding?.kind === "import") binding.readCount++;
    }
  }

  private readMember(node: AstNode): void {
    if (!this.styleImports.has(node.object.name)) return;
    const property = node.computed
      ? this.constantFrom(node.property)
      : node.property.name;
    this.node.strings.add(property ?? EVERYTHING);
  }

  private readText(text: string): void {
    if (text.length > MAX_LITERAL_LENGTH) return;
    for (const token of text.split(/\s+/)) {
      if (token && token.length <= MAX_TOKEN_LENGTH) {
        this.node.strings.add(token);
      }
    }
  }

  private readTemplateText(node: AstNode): void {
    node.quasis.forEach((quasi: AstNode, index: number) => {
      const text: string = quasi.value.cooked ?? quasi.value.raw;
      this.readText(text);
      if (index >= node.expressions.length) return;
      const prefix = text.match(/(?:^|\s)([^\s]*)$/)?.[1];
      if (prefix && prefix.length <= MAX_TOKEN_LENGTH) {
        this.node.strings.add(`${prefix}*`);
      }
    });
  }

  private readIdentifier(node: AstNode, scope: Scope): void {
    if (this.declared.has(node) || isNameOnly(node)) return;
    if (this.isOnlyWritten(node)) return;
    const { parent } = node;
    let member = EVERYTHING;
    if (parent.type === "MemberExpression" && parent.object === node) {
      if (!parent.computed) member = parent.property.name ?? EVERYTHING;
      else if (parent.property.type === "Literal") {
        member = String(parent.property.value);
      }
    } else if (parent.type === "TSQualifiedName" && parent.left === node) {
      member = parent.right.name;
    } else if (
      parent.type === "VariableDeclarator" &&
      parent.init === node &&
      parent.id.type === "ObjectPattern"
    ) {
      const names = pickedNames(parent.id);
      if (names) {
        for (const name of names) {
          this.references.push({ name: node.name, scope, member: name });
        }
        if (names.length > 0) return;
      }
    }
    this.references.push({ name: node.name, scope, member });
  }

  private isOnlyWritten(node: AstNode): boolean {
    const { parent } = node;
    if (parent.type === "AssignmentExpression") {
      return (
        parent.operator === "=" &&
        parent.left === node &&
        parent.parent?.type === "ExpressionStatement"
      );
    }
    if (parent.type !== "MemberExpression" || parent.object !== node) {
      return false;
    }
    const assignment = parent.parent;
    if (
      assignment?.type !== "AssignmentExpression" ||
      assignment.left !== parent ||
      assignment.parent?.parent?.type !== "Program"
    ) {
      return false;
    }
    const binding = this.root.names.get(node.name);
    if (!binding || binding.kind === "import") return false;
    return (
      binding.kind === "function" ||
      binding.kind === "class" ||
      COMPONENT_METADATA.has(parent.property?.name)
    );
  }

  private usesOf(owner: string): Array<[string, string]> {
    let uses = this.node.uses.get(owner);
    if (!uses) {
      uses = [];
      this.node.uses.set(owner, uses);
    }
    return uses;
  }

  private finish(): void {
    const seen = new Set<string>();
    resolveReferences(this.references, (owner, symbol, member) => {
      const key = `${owner}\0${symbol}\0${member}`;
      if (seen.has(key)) return;
      seen.add(key);
      this.usesOf(owner).push([symbol, member]);
    });
    for (const { info, binding } of this.pendingImports) {
      info.dynamicNames.push(...binding.members!);
    }
    this.publishBindings();
  }

  private publishBindings(): void {
    const exportedSymbols = new Set(
      Array.from(this.node.exports.values(), (item) => item.symbol),
    );
    for (const info of this.node.importDetails.values()) {
      info.dynamicNames = [...new Set(info.dynamicNames)];
      for (const entry of info.bindings) {
        const binding = this.bindingsByImport.get(entry)!;
        entry.isUsed =
          binding.readCount > 0 || exportedSymbols.has(entry.local);
      }
    }

    this.node.symbols.clear();
    for (const binding of this.root.names.values()) {
      if (
        binding.kind === "import" ||
        binding.kind === "parameter" ||
        binding.isIgnored
      ) {
        continue;
      }
      this.node.symbols.set(binding.name, {
        name: binding.name,
        kind: binding.kind,
        isExported: binding.isExported,
        ...this.position(binding.start),
      });
    }

    this.node.unusedLocals = [];
    for (const scope of this.nestedScopes) {
      for (const binding of scope.names.values()) {
        if (
          binding.readCount > 0 ||
          binding.isIgnored ||
          binding.isExported ||
          binding.kind === "parameter" ||
          binding.kind === "import"
        ) {
          continue;
        }
        this.node.unusedLocals.push({
          name: binding.name,
          kind: binding.kind,
          isExported: false,
          ...this.position(binding.start),
        });
      }
    }
  }

  private constantFrom(node: AstNode): string | null {
    switch (node?.type) {
      case "Literal":
        return typeof node.value === "string" ? node.value : null;
      case "TemplateLiteral": {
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
      case "BinaryExpression": {
        if (node.operator !== "+") return null;
        let result = "";
        let current = node;
        while (
          current.type === "BinaryExpression" &&
          current.operator === "+"
        ) {
          const right = this.constantFrom(current.right);
          if (right === null) return null;
          result = right + result;
          if (result.length > MAX_LITERAL_LENGTH) return null;
          current = current.left;
        }
        const left = this.constantFrom(current);
        return left === null ? null : left + result;
      }
      case "Identifier":
        return this.constants.get(node.name) ?? null;
      default:
        return null;
    }
  }

  private stringFrom(node: AstNode): string | null {
    const constant = this.constantFrom(node);
    if (constant !== null) return constant;

    switch (node?.type) {
      case "TemplateLiteral": {
        let result = "";
        for (let i = 0; i < node.quasis.length; i++) {
          result += node.quasis[i].value.cooked ?? node.quasis[i].value.raw;
          if (i < node.expressions.length) {
            result += this.stringFrom(node.expressions[i]) ?? "${?}";
          }
        }
        return result.startsWith("${") ? null : result;
      }
      case "BinaryExpression": {
        if (node.operator !== "+") return null;
        const left = this.stringFrom(node.left);
        const right = this.stringFrom(node.right);
        if (left === null) return null;
        return `${left}${right ?? "${?}"}`;
      }
      case "CallExpression": {
        if (
          node.callee.type !== "MemberExpression" ||
          node.callee.object.name !== "path" ||
          !["join", "resolve"].includes(node.callee.property?.name)
        ) {
          return null;
        }
        const parts = node.arguments.map(
          (argument: AstNode) => this.stringFrom(argument) ?? "${?}",
        );
        return parts[0] === "__dirname" ? parts.join("/") : null;
      }
      case "MemberExpression":
        return node.object.type === "MetaProperty" &&
          node.property.name === "dirname"
          ? "__dirname"
          : null;
      case "Identifier":
        return node.name === "__dirname" ? "__dirname" : null;
      default:
        return null;
    }
  }
}
