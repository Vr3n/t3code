import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { isListedThreadLineage } from "@t3tools/contracts";

import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";

export const GRAPH_NODE_WIDTH = 284;
export const GRAPH_NODE_HEIGHT = 116;
const GRAPH_COL_GAP = 104;
const GRAPH_ROW_GAP = 32;
const GRAPH_PADDING_X = 64;
const GRAPH_PADDING_Y = 56;

export interface ProjectGraphNode {
  readonly key: string;
  readonly thread: EnvironmentThreadShell;
  readonly parentKey: string | null;
  readonly childKeys: ReadonlyArray<string>;
  readonly depth: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ProjectGraphEdge {
  readonly id: string;
  readonly sourceKey: string;
  readonly targetKey: string;
  readonly forkRunId: string | null;
  readonly isFork: boolean;
}

export interface ProjectGraph {
  readonly nodes: ReadonlyArray<ProjectGraphNode>;
  readonly nodeByKey: ReadonlyMap<string, ProjectGraphNode>;
  readonly edges: ReadonlyArray<ProjectGraphEdge>;
  readonly bounds: { readonly width: number; readonly height: number };
}

function resolveParentThreadKey(
  thread: EnvironmentThreadShell,
  knownKeys: ReadonlySet<string>,
): string | null {
  const candidateParentId =
    thread.forkedFrom?.type === "run" ? thread.forkedFrom.threadId : thread.lineage.parentThreadId;
  if (!candidateParentId || candidateParentId === thread.id) return null;
  const candidateKey = scopedThreadKey(scopeThreadRef(thread.environmentId, candidateParentId));
  return knownKeys.has(candidateKey) ? candidateKey : null;
}

/**
 * Builds a left-to-right hierarchical graph of a project's threads and their forks.
 */
export function buildProjectGraph(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  positionOverrides?: ReadonlyMap<string, { readonly x: number; readonly y: number }>,
): ProjectGraph {
  const visibleThreads = threads
    .filter((thread) => isListedThreadLineage(thread.lineage) && thread.archivedAt === null)
    .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));

  const threadByKey = new Map<string, EnvironmentThreadShell>();
  for (const thread of visibleThreads) {
    threadByKey.set(scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)), thread);
  }
  const knownKeys = new Set(threadByKey.keys());

  const parentByKey = new Map<string, string | null>();
  const childrenByKey = new Map<string, string[]>();
  for (const key of knownKeys) {
    childrenByKey.set(key, []);
  }

  for (const [key, thread] of threadByKey) {
    const parentKey = resolveParentThreadKey(thread, knownKeys);
    parentByKey.set(key, parentKey);
    if (parentKey !== null) {
      childrenByKey.get(parentKey)?.push(key);
    }
  }

  const roots = visibleThreads
    .map((thread) => scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)))
    .filter((key) => parentByKey.get(key) === null);

  // Guard against disconnected cycles if any ever occur.
  const visited = new Set<string>();
  const subtreeSpan = new Map<string, number>();

  const measureSpan = (key: string): number => {
    if (visited.has(key)) return 1;
    visited.add(key);
    const children = childrenByKey.get(key) ?? [];
    if (children.length === 0) {
      subtreeSpan.set(key, 1);
      return 1;
    }
    let total = 0;
    for (const childKey of children) {
      total += measureSpan(childKey);
    }
    const span = Math.max(1, total);
    subtreeSpan.set(key, span);
    return span;
  };

  for (const rootKey of roots) {
    measureSpan(rootKey);
  }
  for (const key of knownKeys) {
    if (!visited.has(key)) {
      roots.push(key);
      parentByKey.set(key, null);
      measureSpan(key);
    }
  }

  const placed = new Set<string>();
  const nodes: ProjectGraphNode[] = [];
  const edges: ProjectGraphEdge[] = [];

  const placeSubtree = (key: string, depth: number, startSlot: number) => {
    if (placed.has(key)) return;
    placed.add(key);
    const thread = threadByKey.get(key);
    if (!thread) return;

    const span = subtreeSpan.get(key) ?? 1;
    const centerSlot = startSlot + (span - 1) / 2;
    const defaultX = GRAPH_PADDING_X + depth * (GRAPH_NODE_WIDTH + GRAPH_COL_GAP);
    const defaultY = GRAPH_PADDING_Y + centerSlot * (GRAPH_NODE_HEIGHT + GRAPH_ROW_GAP);
    const override = positionOverrides?.get(key);

    const parentKey = parentByKey.get(key) ?? null;
    const childKeys = childrenByKey.get(key) ?? [];

    nodes.push({
      key,
      thread,
      parentKey,
      childKeys,
      depth,
      x: override?.x ?? defaultX,
      y: override?.y ?? defaultY,
      width: GRAPH_NODE_WIDTH,
      height: GRAPH_NODE_HEIGHT,
    });

    if (parentKey !== null) {
      edges.push({
        id: `${parentKey}->${key}`,
        sourceKey: parentKey,
        targetKey: key,
        forkRunId: thread.forkedFrom?.type === "run" ? thread.forkedFrom.runId : null,
        isFork: thread.forkedFrom?.type === "run" || thread.lineage.relationshipToParent === "fork",
      });
    }

    let cursor = startSlot;
    for (const childKey of childKeys) {
      const childSpan = subtreeSpan.get(childKey) ?? 1;
      placeSubtree(childKey, depth + 1, cursor);
      cursor += childSpan;
    }
  };

  let rootCursor = 0;
  for (const rootKey of roots) {
    const span = subtreeSpan.get(rootKey) ?? 1;
    placeSubtree(rootKey, 0, rootCursor);
    rootCursor += span;
  }

  const nodeByKey = new Map(nodes.map((node) => [node.key, node] as const));
  let maxX = 800;
  let maxY = 500;
  for (const node of nodes) {
    maxX = Math.max(maxX, node.x + node.width + GRAPH_PADDING_X);
    maxY = Math.max(maxY, node.y + node.height + GRAPH_PADDING_Y);
  }

  return {
    nodes,
    nodeByKey,
    edges,
    bounds: { width: maxX, height: maxY },
  };
}

/** Computes a smooth horizontal cubic Bezier SVG path between a parent node and child node. */
export function buildEdgeBezierPath(
  source: { readonly x: number; readonly y: number },
  target: { readonly x: number; readonly y: number },
): string {
  const dx = Math.abs(target.x - source.x);
  const controlOffset = Math.max(48, Math.min(160, dx * 0.5));
  return `M ${source.x} ${source.y} C ${source.x + controlOffset} ${source.y}, ${target.x - controlOffset} ${target.y}, ${target.x} ${target.y}`;
}

export interface PromptGraphCluster {
  readonly key: string;
  readonly group: SidebarProjectSnapshot;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly threadCount: number;
  readonly forkCount: number;
}

export interface PromptGraph extends ProjectGraph {
  readonly clusters: ReadonlyArray<PromptGraphCluster>;
}

const CLUSTER_GAP = 44;
const CLUSTER_HEADER_HEIGHT = 44;
const CLUSTER_INSET = 16;
const CLUSTER_START_Y = 40;

function threadsForProject(
  group: SidebarProjectSnapshot,
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyArray<EnvironmentThreadShell> {
  const refs = new Set(
    group.memberProjectRefs.map((ref) => `${ref.environmentId}:${ref.projectId}`),
  );
  return threads.filter((thread) => refs.has(`${thread.environmentId}:${thread.projectId}`));
}

/**
 * Lays every project's prompt tree out on one canvas, stacked top to bottom. Each project is a
 * labeled cluster, so unrelated root threads never look like they share a conversation.
 */
export function buildPromptGraph(
  groups: ReadonlyArray<SidebarProjectSnapshot>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  positionOverrides?: ReadonlyMap<string, { readonly x: number; readonly y: number }>,
): PromptGraph {
  const nodes: ProjectGraphNode[] = [];
  const edges: ProjectGraphEdge[] = [];
  const clusters: PromptGraphCluster[] = [];
  let cursorY = CLUSTER_START_Y;
  let maxWidth = 900;

  for (const group of groups) {
    const graph = buildProjectGraph(threadsForProject(group, threads));
    if (graph.nodes.length === 0) continue;

    const offsetX = CLUSTER_INSET;
    const offsetY = cursorY + CLUSTER_HEADER_HEIGHT;
    for (const node of graph.nodes) {
      const override = positionOverrides?.get(node.key);
      nodes.push({
        ...node,
        x: override?.x ?? node.x + offsetX,
        y: override?.y ?? node.y + offsetY,
      });
    }
    edges.push(...graph.edges);

    const width = graph.bounds.width + CLUSTER_INSET * 2;
    const height = graph.bounds.height + CLUSTER_HEADER_HEIGHT + CLUSTER_INSET;
    clusters.push({
      key: group.projectKey,
      group,
      x: CLUSTER_INSET,
      y: cursorY,
      width,
      height,
      threadCount: graph.nodes.length,
      forkCount: graph.edges.filter((edge) => edge.isFork).length,
    });
    maxWidth = Math.max(maxWidth, width + CLUSTER_INSET * 2);
    cursorY += height + CLUSTER_GAP;
  }

  return {
    nodes,
    nodeByKey: new Map(nodes.map((node) => [node.key, node] as const)),
    edges,
    clusters,
    bounds: {
      width: maxWidth,
      height: Math.max(560, cursorY),
    },
  };
}
