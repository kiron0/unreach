import * as fs from "fs";
import * as path from "path";
import type { DependencyGraph } from "../lib/graph.js";
import { serializeForScript } from "./sanitize.js";

const VIS_NETWORK_URL =
  "https://unpkg.com/vis-network@10.3.1/standalone/umd/vis-network.min.js";
const VIS_NETWORK_INTEGRITY =
  "sha384-ry30ta6kfiKNReNp8R3XU/0uosOkLb2hAksYyT6mHHf3WePwRduubowP18Y3NUtv";

export function generateDependencyGraph(
  graph: DependencyGraph,
  outputPath: string,
  cwd: string,
): void {
  const nodes = graph.getNodes();
  const nodesData: Array<{
    id: string;
    label: string;
    group: number;
    title: string;
    value: number;
    color: { background: string; border: string };
  }> = [];
  const edgesData: Array<{
    from: string;
    to: string;
    arrows: string;
    color: { color: string };
    title: string;
  }> = [];

  const fileToId = new Map<string, string>();
  let nodeId = 0;

  for (const [filePath, node] of nodes) {
    const relativePath = path.relative(cwd, filePath);
    const id = `node_${nodeId++}`;
    fileToId.set(filePath, id);

    const isEntryPoint = node.isEntryPoint;
    const importCount = node.imports.length;
    const exportCount = node.exports.size;
    const symbolCount = node.symbols.size;

    nodesData.push({
      id,
      label: path.basename(relativePath) || relativePath,
      group: isEntryPoint ? 1 : 0,
      title: `${relativePath}\nImports: ${importCount}\nExports: ${exportCount}\nDeclarations: ${symbolCount}`,
      value: importCount + exportCount + symbolCount + 1,
      color: isEntryPoint
        ? { background: "#34c08d", border: "#34c08d" }
        : { background: "#5f6b63", border: "#8a948c" },
    });
  }

  for (const [filePath, node] of nodes) {
    const fromId = fileToId.get(filePath);
    if (!fromId) continue;

    const targets = new Map<
      string,
      { importPath: string; isDynamic: boolean }
    >();
    for (const [importPath, info] of node.importDetails) {
      const resolved = graph.resolveImport(importPath, filePath);
      const toId = resolved ? fileToId.get(resolved) : undefined;
      if (toId && toId !== fromId && !targets.has(toId)) {
        targets.set(toId, {
          importPath,
          isDynamic: info.bindings.length === 0 && info.dynamicNames.length > 0,
        });
      }
    }

    for (const [toId, { importPath, isDynamic }] of targets) {
      edgesData.push({
        from: fromId,
        to: toId,
        arrows: "to",
        color: { color: isDynamic ? "#c98a2b" : "#8a948c" },
        title: isDynamic ? `import("${importPath}")` : `import "${importPath}"`,
      });
    }
  }

  const html = generateHTML(nodesData, edgesData);
  fs.writeFileSync(outputPath, html, "utf-8");
}

function generateHTML(
  nodes: Array<{
    id: string;
    label: string;
    group: number;
    title: string;
    value: number;
    color: { background: string; border: string };
  }>,
  edges: Array<{
    from: string;
    to: string;
    arrows: string;
    color: { color: string };
    title: string;
  }>,
): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Unreach dependency graph</title>
  <script src="${VIS_NETWORK_URL}" integrity="${VIS_NETWORK_INTEGRITY}" crossorigin="anonymous" referrerpolicy="no-referrer"></script>
  <style>
    body {
      margin: 0;
      padding: 20px;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, Cantarell, sans-serif;
      background: #131614;
      color: #e6ebe4;
    }
    #header {
      margin-bottom: 20px;
    }
    h1 {
      margin: 0 0 10px 0;
      color: #e6ebe4;
      font-weight: 500;
    }
    #info {
      color: #a0aaa2;
      font-size: 14px;
    }
    #network {
      width: 100%;
      height: calc(100vh - 150px);
      border: 1px solid #2b312d;
      border-radius: 4px;
      background: #191d1a;
    }
    #legend {
      margin-top: 20px;
      padding: 15px;
      background: #191d1a;
      border-radius: 4px;
      border: 1px solid #2b312d;
    }
    .legend-item {
      display: inline-block;
      margin-right: 20px;
      margin-bottom: 10px;
    }
    .legend-color {
      display: inline-block;
      width: 20px;
      height: 20px;
      border-radius: 3px;
      margin-right: 8px;
      vertical-align: middle;
    }
    .legend-entry { background: #34c08d; }
    .legend-regular { background: #8a948c; }
    .legend-dynamic { background: #c98a2b; }
  </style>
</head>
<body>
  <div id="header">
    <h1>Dependency graph</h1>
    <div id="info">
      ${nodes.length} files, ${edges.length} imports, ${nodes.filter((n) => n.group === 1).length} entry points
    </div>
  </div>
  <div id="network"></div>
  <div id="legend">
    <div class="legend-item">
      <span class="legend-color legend-entry"></span>
      <span>Entry points</span>
    </div>
    <div class="legend-item">
      <span class="legend-color legend-regular"></span>
      <span>Imports</span>
    </div>
    <div class="legend-item">
      <span class="legend-color legend-dynamic"></span>
      <span>Dynamic imports</span>
    </div>
  </div>

  <script type="text/javascript">
    const nodes = new vis.DataSet(${serializeForScript(nodes)});
    const edges = new vis.DataSet(${serializeForScript(edges)});

    const data = {
      nodes: nodes,
      edges: edges
    };

    const options = {
      nodes: {
        shape: 'dot',
        size: 16,
        font: {
          size: 14,
          color: '#e6ebe4'
        },
        borderWidth: 2
      },
      edges: {
        width: 2,
        smooth: {
          type: 'continuous',
          roundness: 0.5
        }
      },
      physics: {
        enabled: true,
        stabilization: {
          enabled: true,
          iterations: 200
        },
        barnesHut: {
          gravitationalConstant: -2000,
          centralGravity: 0.1,
          springLength: 200,
          springConstant: 0.04,
          damping: 0.09
        }
      },
      interaction: {
        hover: true,
        tooltipDelay: 100,
        zoomView: true,
        dragView: true
      }
    };

    const container = document.getElementById('network');
    const network = new vis.Network(container, data, options);
  </script>
</body>
</html>`;
}
