export function extractPackageName(importPath: string): string | null {
  const parts = importPath.split("/");
  if (parts[0].startsWith("@")) {
    return parts.length >= 2 && parts[1] ? `${parts[0]}/${parts[1]}` : null;
  }
  return parts[0] || null;
}
