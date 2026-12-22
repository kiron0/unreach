import type { SymbolKind } from "../types/index.js";

export type BindingKind = SymbolKind | "import" | "parameter";

export interface Binding {
  name: string;
  kind: BindingKind;
  start: number;
  isTopLevel: boolean;
  isExported: boolean;
  isIgnored: boolean;
  readCount: number;
  members: Set<string> | null;
}

export class Scope {
  readonly names = new Map<string, Binding>();

  constructor(
    readonly parent: Scope | null,
    readonly isFunction: boolean,
    readonly owner: Binding | null = null,
  ) {}

  get functionScope(): Scope {
    let scope: Scope = this;
    while (!scope.isFunction && scope.parent) scope = scope.parent;
    return scope;
  }

  declare(
    name: string,
    kind: BindingKind,
    start: number,
    options: { isExported?: boolean; isIgnored?: boolean } = {},
  ): Binding {
    const existing = this.names.get(name);
    if (existing) {
      existing.isExported ||= options.isExported ?? false;
      return existing;
    }
    const binding: Binding = {
      name,
      kind,
      start,
      isTopLevel: this.parent === null,
      isExported: options.isExported ?? false,
      isIgnored: options.isIgnored ?? false,
      readCount: 0,
      members: null,
    };
    this.names.set(name, binding);
    return binding;
  }
}

export interface Reference {
  name: string;
  scope: Scope;
  member: string;
}

export function resolveReferences(
  references: Reference[],
  onTopLevelUse: (owner: string, symbol: string, member: string) => void,
): void {
  for (const { name, scope, member } of references) {
    let target: Binding | undefined;
    for (
      let current: Scope | null = scope;
      current && !target;
      current = current.parent
    ) {
      target = current.names.get(name);
    }
    if (!target) continue;

    let isInsideItself = false;
    let owner = "";
    for (let current: Scope | null = scope; current; current = current.parent) {
      if (!current.owner) continue;
      if (current.owner === target) isInsideItself = true;
      if (current.owner.isTopLevel) owner = current.owner.name;
    }
    if (isInsideItself) continue;

    target.readCount++;
    if (target.members) target.members.add(member);
    if (target.isTopLevel) onTopLevelUse(owner, name, member);
  }
}
