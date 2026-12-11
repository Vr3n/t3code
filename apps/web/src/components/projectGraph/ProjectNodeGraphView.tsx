import { scopedThreadKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import { groupIconFallbacks } from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { GitForkIcon, Maximize2Icon, MinusIcon, PlusIcon, RotateCcwIcon } from "lucide-react";
import {
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
  useRef,
  useState,
} from "react";

import { useHandleNewThread } from "~/hooks/useHandleNewThread";
import { cn } from "~/lib/utils";
import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";
import { ProjectFavicon } from "../ProjectFavicon";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarInset, SidebarTrigger } from "../ui/sidebar";
import { ForkFromNodeDialog } from "./ForkFromNodeDialog";
import { ProjectGraphChatPanel } from "./ProjectGraphChatPanel";
import {
  buildEdgeBezierPath,
  buildProjectGraph,
  GRAPH_NODE_HEIGHT,
  GRAPH_NODE_WIDTH,
  type ProjectGraphEdge,
  type ProjectGraphNode,
} from "./projectGraphLayout";

type DragState =
  | { readonly kind: "idle" }
  | {
      readonly kind: "pan";
      readonly startClientX: number;
      readonly startClientY: number;
      readonly startPanX: number;
      readonly startPanY: number;
    }
  | {
      readonly kind: "move-node";
      readonly nodeKey: string;
      readonly startClientX: number;
      readonly startClientY: number;
      readonly startNodeX: number;
      readonly startNodeY: number;
      readonly moved: boolean;
    }
  | {
      readonly kind: "fork-wire";
      readonly sourceKey: string;
      readonly sourcePort: { readonly x: number; readonly y: number };
      readonly cursorCanvasX: number;
      readonly cursorCanvasY: number;
    };

function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(diffMs) || diffMs < 60_000) return "just now";
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d`;
}

function nodeStatusDotClass(thread: EnvironmentThreadShell): string {
  const status = thread.latestRun?.status;
  if (status === "running" || status === "starting" || status === "preparing") {
    return "bg-info";
  }
  if (status === "failed") return "bg-error";
  if (status === "interrupted") return "bg-warning";
  return "bg-muted-foreground/50";
}

export function ProjectNodeGraphView(props: {
  readonly group: SidebarProjectSnapshot;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
}) {
  const gt = useGT();
  const { handleNewThread } = useHandleNewThread();
  const canvasRef = useRef<HTMLDivElement>(null);

  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [positionOverrides, setPositionOverrides] = useState<
    Map<string, { readonly x: number; readonly y: number }>
  >(() => new Map());
  const [selectedNodeKey, setSelectedNodeKey] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [dragState, setDragState] = useState<DragState>({ kind: "idle" });
  const [forkDialogState, setForkDialogState] = useState<{
    readonly sourceThread: EnvironmentThreadShell | null;
    readonly dropPosition: { readonly x: number; readonly y: number } | null;
  }>({ sourceThread: null, dropPosition: null });

  const graph = buildProjectGraph(props.threads, positionOverrides);

  const selectedNode = selectedNodeKey ? (graph.nodeByKey.get(selectedNodeKey) ?? null) : null;
  const selectedParentNode = selectedNode?.parentKey
    ? (graph.nodeByKey.get(selectedNode.parentKey) ?? null)
    : null;

  const clientToCanvas = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (clientX - rect.left - pan.x) / zoom,
      y: (clientY - rect.top - pan.y) / zoom,
    };
  };

  const handleFitView = () => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || graph.nodes.length === 0) {
      setPan({ x: 0, y: 0 });
      setZoom(1);
      return;
    }
    const scaleX = rect.width / Math.max(1, graph.bounds.width);
    const scaleY = rect.height / Math.max(1, graph.bounds.height);
    const nextZoom = Math.max(0.4, Math.min(1.1, Math.min(scaleX, scaleY) * 0.9));
    setZoom(nextZoom);
    setPan({
      x: Math.max(24, (rect.width - graph.bounds.width * nextZoom) / 2),
      y: Math.max(24, (rect.height - graph.bounds.height * nextZoom) / 2),
    });
  };

  const handleResetLayout = () => {
    setPositionOverrides(new Map());
    setPan({ x: 0, y: 0 });
    setZoom(1);
  };

  const handleWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const factor = event.deltaY < 0 ? 1.08 : 0.92;
    const nextZoom = Math.max(0.35, Math.min(2, zoom * factor));
    const cursorX = event.clientX - rect.left;
    const cursorY = event.clientY - rect.top;
    const canvasX = (cursorX - pan.x) / zoom;
    const canvasY = (cursorY - pan.y) / zoom;
    setZoom(nextZoom);
    setPan({
      x: cursorX - canvasX * nextZoom,
      y: cursorY - canvasY * nextZoom,
    });
  };

  const handleCanvasPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest("[data-graph-interactive]")) return;
    setSelectedEdgeId(null);
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragState({
      kind: "pan",
      startClientX: event.clientX,
      startClientY: event.clientY,
      startPanX: pan.x,
      startPanY: pan.y,
    });
  };

  const handleNodePointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
    node: ProjectGraphNode,
  ) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest("[data-graph-port]")) return;
    event.stopPropagation();
    canvasRef.current?.setPointerCapture(event.pointerId);
    setDragState({
      kind: "move-node",
      nodeKey: node.key,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startNodeX: node.x,
      startNodeY: node.y,
      moved: false,
    });
  };

  const startForkWire = (
    event: ReactPointerEvent<HTMLElement | SVGElement>,
    sourceNode: ProjectGraphNode,
    side: "right" | "bottom" = "right",
  ) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    canvasRef.current?.setPointerCapture(event.pointerId);
    const sourcePort =
      side === "right"
        ? { x: sourceNode.x + sourceNode.width, y: sourceNode.y + sourceNode.height / 2 }
        : { x: sourceNode.x + sourceNode.width / 2, y: sourceNode.y + sourceNode.height };
    const cursor = clientToCanvas(event.clientX, event.clientY);
    setDragState({
      kind: "fork-wire",
      sourceKey: sourceNode.key,
      sourcePort,
      cursorCanvasX: cursor.x,
      cursorCanvasY: cursor.y,
    });
  };

  const handleCanvasPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragState.kind === "idle") return;
    if (dragState.kind === "pan") {
      setPan({
        x: dragState.startPanX + (event.clientX - dragState.startClientX),
        y: dragState.startPanY + (event.clientY - dragState.startClientY),
      });
      return;
    }
    if (dragState.kind === "move-node") {
      const dx = (event.clientX - dragState.startClientX) / zoom;
      const dy = (event.clientY - dragState.startClientY) / zoom;
      const moved = dragState.moved || Math.hypot(dx, dy) > 4;
      if (!moved) return;
      if (!dragState.moved) {
        setDragState({ ...dragState, moved: true });
      }
      setPositionOverrides((prev) => {
        const next = new Map(prev);
        next.set(dragState.nodeKey, {
          x: dragState.startNodeX + dx,
          y: dragState.startNodeY + dy,
        });
        return next;
      });
      return;
    }
    if (dragState.kind === "fork-wire") {
      const cursor = clientToCanvas(event.clientX, event.clientY);
      setDragState({
        ...dragState,
        cursorCanvasX: cursor.x,
        cursorCanvasY: cursor.y,
      });
    }
  };

  const handleCanvasPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragState.kind === "idle") return;
    if (canvasRef.current?.hasPointerCapture(event.pointerId)) {
      canvasRef.current.releasePointerCapture(event.pointerId);
    }

    if (dragState.kind === "move-node" && !dragState.moved) {
      setSelectedNodeKey(dragState.nodeKey);
      setSelectedEdgeId(null);
    } else if (dragState.kind === "fork-wire") {
      const sourceNode = graph.nodeByKey.get(dragState.sourceKey);
      if (sourceNode) {
        const dropPos = {
          x: Math.max(24, dragState.cursorCanvasX - GRAPH_NODE_WIDTH / 2),
          y: Math.max(24, dragState.cursorCanvasY - GRAPH_NODE_HEIGHT / 2),
        };
        setForkDialogState({
          sourceThread: sourceNode.thread,
          dropPosition: dropPos,
        });
      }
    }
    setDragState({ kind: "idle" });
  };

  const handleEdgeClick = (edge: ProjectGraphEdge) => {
    setSelectedEdgeId(edge.id);
    const targetNode = graph.nodeByKey.get(edge.targetKey);
    if (targetNode) {
      setSelectedNodeKey(targetNode.key);
    }
  };

  const forkCount = graph.edges.filter((edge) => edge.isFork).length;

  return (
    <SidebarInset className="flex h-dvh flex-col overflow-hidden">
      <header className="flex h-[52px] shrink-0 items-center justify-between gap-3 border-b border-border/80 bg-background px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <SidebarTrigger className="md:hidden" />
          <ProjectFavicon
            project={props.group}
            fallbackProjects={groupIconFallbacks(props.group.memberProjects, props.group)}
            className="size-4 shrink-0"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-sm font-semibold text-foreground">
                {props.group.displayName}
              </h1>
              <span className="rounded-md border border-border/70 bg-muted/50 px-1.5 py-0.5 text-2xs font-medium text-muted-foreground tabular-nums">
                {graph.nodes.length} <T>nodes</T> · {forkCount} <T>forks</T>
              </span>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <div className="hidden items-center gap-0.5 rounded-lg border border-border/70 bg-card/60 p-0.5 sm:flex">
            <SharedTooltipTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Zoom out`}
                  onClick={() => setZoom((z) => Math.max(0.35, z / 1.15))}
                />
              }
              label={gt`Zoom out`}
              side="bottom"
            >
              <MinusIcon className="size-3.5" aria-hidden />
            </SharedTooltipTrigger>
            <span className="min-w-11 text-center text-2xs font-medium text-muted-foreground tabular-nums">
              {Math.round(zoom * 100)}%
            </span>
            <SharedTooltipTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Zoom in`}
                  onClick={() => setZoom((z) => Math.min(2, z * 1.15))}
                />
              }
              label={gt`Zoom in`}
              side="bottom"
            >
              <PlusIcon className="size-3.5" aria-hidden />
            </SharedTooltipTrigger>
            <SharedTooltipTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Fit view`}
                  onClick={handleFitView}
                />
              }
              label={gt`Fit view`}
              side="bottom"
            >
              <Maximize2Icon className="size-3" aria-hidden />
            </SharedTooltipTrigger>
            <SharedTooltipTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Reset layout`}
                  onClick={handleResetLayout}
                />
              }
              label={gt`Reset layout`}
              side="bottom"
            >
              <RotateCcwIcon className="size-3" aria-hidden />
            </SharedTooltipTrigger>
          </div>

          <Button
            size="xs"
            onClick={() =>
              void handleNewThread(scopeProjectRef(props.group.environmentId, props.group.id))
            }
          >
            <PlusIcon className="size-3.5" aria-hidden />
            <T>New thread</T>
          </Button>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <div
          ref={canvasRef}
          onWheel={handleWheel}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
          onPointerCancel={handleCanvasPointerUp}
          className={cn(
            "relative min-w-0 flex-1 overflow-hidden select-none",
            dragState.kind === "pan" ? "cursor-grabbing" : "cursor-grab",
          )}
          style={{
            backgroundImage:
              "radial-gradient(circle, color-mix(in srgb, var(--border) 75%, transparent) 1px, transparent 1px)",
            backgroundSize: `${24 * zoom}px ${24 * zoom}px`,
            backgroundPosition: `${pan.x}px ${pan.y}px`,
          }}
        >
          {graph.nodes.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
              <div className="flex size-10 items-center justify-center rounded-xl border border-border/80 bg-card text-muted-foreground">
                <GitForkIcon className="size-5" aria-hidden />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-medium text-foreground">
                  <T>No threads in this project yet</T>
                </p>
                <p className="max-w-sm text-xs text-muted-foreground">
                  <T>
                    Start a thread, then drag from any node edge to fork from a specific prompt or
                    agent reply.
                  </T>
                </p>
              </div>
              <Button
                size="sm"
                onClick={() =>
                  void handleNewThread(scopeProjectRef(props.group.environmentId, props.group.id))
                }
              >
                <PlusIcon className="size-3.5" aria-hidden />
                <T>New thread</T>
              </Button>
            </div>
          ) : (
            <div
              className="absolute top-0 left-0 origin-top-left"
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                width: graph.bounds.width,
                height: graph.bounds.height,
              }}
            >
              <svg
                width={graph.bounds.width}
                height={graph.bounds.height}
                className="pointer-events-none absolute top-0 left-0 overflow-visible"
              >
                {graph.edges.map((edge) => {
                  const source = graph.nodeByKey.get(edge.sourceKey);
                  const target = graph.nodeByKey.get(edge.targetKey);
                  if (!source || !target) return null;

                  const start = {
                    x: source.x + source.width,
                    y: source.y + source.height / 2,
                  };
                  const end = {
                    x: target.x,
                    y: target.y + target.height / 2,
                  };
                  const pathD = buildEdgeBezierPath(start, end);
                  const midX = (start.x + end.x) / 2;
                  const midY = (start.y + end.y) / 2;
                  const isSelected = selectedEdgeId === edge.id;

                  return (
                    <g key={edge.id} className="pointer-events-auto" data-graph-interactive>
                      <path
                        d={pathD}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={18}
                        className="cursor-pointer"
                        onClick={() => handleEdgeClick(edge)}
                        onPointerDown={(event) => {
                          // Dragging directly from an edge branches a sibling fork from the same parent.
                          if (event.shiftKey) startForkWire(event, source, "right");
                        }}
                      />
                      <path
                        d={pathD}
                        fill="none"
                        stroke={isSelected ? "var(--primary)" : "var(--border)"}
                        strokeWidth={isSelected ? 2.5 : 1.75}
                        className="pointer-events-none transition-colors"
                      />
                      <g
                        transform={`translate(${midX}, ${midY})`}
                        className="cursor-pointer"
                        onClick={(event) => {
                          event.stopPropagation();
                          setForkDialogState({
                            sourceThread: source.thread,
                            dropPosition: { x: target.x, y: target.y + GRAPH_NODE_HEIGHT + 32 },
                          });
                        }}
                      >
                        <circle
                          r={11}
                          className={cn(
                            "fill-card stroke-border transition-colors hover:stroke-primary",
                            isSelected && "stroke-primary",
                          )}
                          strokeWidth={1.5}
                        />
                        <text
                          textAnchor="middle"
                          dominantBaseline="central"
                          className="fill-muted-foreground text-2xs font-medium select-none"
                        >
                          +
                        </text>
                      </g>
                    </g>
                  );
                })}

                {dragState.kind === "fork-wire" ? (
                  <path
                    d={buildEdgeBezierPath(dragState.sourcePort, {
                      x: dragState.cursorCanvasX,
                      y: dragState.cursorCanvasY,
                    })}
                    fill="none"
                    stroke="var(--primary)"
                    strokeWidth={2}
                    strokeDasharray="6 4"
                    className="pointer-events-none"
                  />
                ) : null}
              </svg>

              {graph.nodes.map((node) => {
                const isSelected = selectedNodeKey === node.key;
                const isFork =
                  node.thread.forkedFrom?.type === "run" ||
                  node.thread.lineage.relationshipToParent === "fork";

                return (
                  <div
                    key={node.key}
                    data-graph-interactive
                    onPointerDown={(event) => handleNodePointerDown(event, node)}
                    style={{
                      left: node.x,
                      top: node.y,
                      width: node.width,
                      height: node.height,
                    }}
                    className={cn(
                      "group/node absolute flex cursor-pointer flex-col justify-between rounded-xl border bg-card p-3 shadow-sm transition-shadow hover:shadow-md",
                      isSelected
                        ? "border-primary ring-2 ring-primary/30"
                        : "border-border/80 hover:border-border",
                    )}
                  >
                    <div className="flex items-start gap-2">
                      <span
                        className={cn(
                          "mt-1.5 size-2 shrink-0 rounded-full",
                          nodeStatusDotClass(node.thread),
                        )}
                      />
                      <div className="min-w-0 flex-1">
                        <h3 className="line-clamp-2 text-xs leading-snug font-medium text-foreground">
                          {node.thread.title}
                        </h3>
                      </div>
                      {isFork ? (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border/70 bg-muted/60 px-1.5 py-0.5 text-3xs font-medium text-muted-foreground">
                          <GitForkIcon className="size-2.5" aria-hidden />
                          <T>Fork</T>
                        </span>
                      ) : null}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 text-2xs text-muted-foreground">
                      <span className="truncate tabular-nums">
                        {formatRelativeTime(node.thread.updatedAt)}
                        {node.childKeys.length > 0
                          ? ` · ${node.childKeys.length} ${node.childKeys.length === 1 ? "fork" : "forks"}`
                          : ""}
                      </span>

                      <button
                        type="button"
                        data-graph-port
                        onClick={(event) => {
                          event.stopPropagation();
                          setForkDialogState({
                            sourceThread: node.thread,
                            dropPosition: {
                              x: node.x + GRAPH_NODE_WIDTH + 104,
                              y: node.y + GRAPH_NODE_HEIGHT + 32,
                            },
                          });
                        }}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-2xs font-medium text-muted-foreground opacity-0 transition-opacity group-hover/node:opacity-100 hover:bg-accent hover:text-foreground"
                      >
                        <GitForkIcon className="size-3" aria-hidden />
                        <T>Fork</T>
                      </button>
                    </div>

                    {/* Right edge drag-to-fork port */}
                    <SharedTooltipTrigger
                      render={
                        <button
                          type="button"
                          data-graph-port
                          aria-label={gt`Drag from edge to fork from ${node.thread.title}`}
                          onPointerDown={(event) => startForkWire(event, node, "right")}
                          className={cn(
                            "absolute top-1/2 -right-2.5 flex size-5 -translate-y-1/2 cursor-crosshair items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-xs transition-all hover:scale-110 hover:border-primary hover:bg-primary hover:text-primary-foreground",
                            "opacity-75 group-hover/node:opacity-100",
                          )}
                        />
                      }
                      label={gt`Drag from edge to fork from a reply`}
                      side="left"
                    >
                      <GitForkIcon className="size-2.5" aria-hidden />
                    </SharedTooltipTrigger>

                    {/* Bottom edge drag-to-fork port */}
                    <SharedTooltipTrigger
                      render={
                        <button
                          type="button"
                          data-graph-port
                          aria-label={gt`Drag from bottom edge to fork from ${node.thread.title}`}
                          onPointerDown={(event) => startForkWire(event, node, "bottom")}
                          className="absolute -bottom-2.5 left-1/2 flex size-5 -translate-x-1/2 cursor-crosshair items-center justify-center rounded-full border border-border bg-card text-muted-foreground opacity-0 shadow-xs transition-all group-hover/node:opacity-100 hover:scale-110 hover:border-primary hover:bg-primary hover:text-primary-foreground"
                        />
                      }
                      label={gt`Drag from edge to fork from a reply`}
                      side="bottom"
                    >
                      <PlusIcon className="size-2.5" aria-hidden />
                    </SharedTooltipTrigger>
                  </div>
                );
              })}
            </div>
          )}

          {/* Subtle helper legend in bottom-left */}
          <div className="pointer-events-none absolute bottom-3 left-3 rounded-lg border border-border/70 bg-card/90 px-2.5 py-1.5 text-2xs text-muted-foreground backdrop-blur-xs">
            <T>Click a node to view full chat · Drag a node edge to fork from any reply</T>
          </div>
        </div>

        {selectedNode ? (
          <ProjectGraphChatPanel
            thread={selectedNode.thread}
            parentThread={selectedParentNode?.thread ?? null}
            onSelectThread={(ref) => setSelectedNodeKey(scopedThreadKey(ref))}
            onRequestFork={(thread) =>
              setForkDialogState({
                sourceThread: thread,
                dropPosition: null,
              })
            }
            onClose={() => setSelectedNodeKey(null)}
          />
        ) : null}
      </div>

      <ForkFromNodeDialog
        open={forkDialogState.sourceThread !== null}
        sourceThread={forkDialogState.sourceThread}
        onOpenChange={(open) => {
          if (!open) setForkDialogState({ sourceThread: null, dropPosition: null });
        }}
        onForkCreated={(targetRef: ScopedThreadRef) => {
          const newKey = scopedThreadKey(targetRef);
          if (forkDialogState.dropPosition) {
            const drop = forkDialogState.dropPosition;
            setPositionOverrides((prev) => {
              const next = new Map(prev);
              next.set(newKey, drop);
              return next;
            });
          }
          setSelectedNodeKey(newKey);
        }}
      />
    </SidebarInset>
  );
}
