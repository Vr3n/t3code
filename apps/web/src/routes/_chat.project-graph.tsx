import { createFileRoute } from "@tanstack/react-router";
import { T } from "gt-react";
import { GitForkIcon } from "lucide-react";

import { ProjectNodeGraphView } from "~/components/projectGraph/ProjectNodeGraphView";
import { SidebarInset, SidebarTrigger } from "~/components/ui/sidebar";
import { useSidebarProjectGroups } from "~/hooks/useSidebarProjectGroups";
import { useThreadShellsForProjectRefs } from "~/state/entities";

interface ProjectGraphSearch {
  readonly project: string | undefined;
}

export const Route = createFileRoute("/_chat/project-graph")({
  validateSearch: (raw: Record<string, unknown>): ProjectGraphSearch => ({
    project: typeof raw.project === "string" && raw.project.trim() ? raw.project.trim() : undefined,
  }),
  component: ProjectGraphRoute,
});

function ProjectGraphRoute() {
  const { project: projectKey } = Route.useSearch();
  const projectGroups = useSidebarProjectGroups();
  const group =
    (projectKey ? projectGroups.find((candidate) => candidate.projectKey === projectKey) : null) ??
    projectGroups[0] ??
    null;

  const threads = useThreadShellsForProjectRefs(group?.memberProjectRefs ?? []);

  if (!group) {
    return (
      <SidebarInset className="flex h-dvh flex-col">
        <header className="flex h-[52px] shrink-0 items-center gap-2 border-b border-border/80 px-4">
          <SidebarTrigger className="md:hidden" />
          <h1 className="text-sm font-semibold text-foreground">
            <T>Project node graph</T>
          </h1>
        </header>
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
          <GitForkIcon className="size-6 text-muted-foreground" aria-hidden />
          <p className="text-sm font-medium text-foreground">
            <T>No project selected</T>
          </p>
          <p className="text-xs text-muted-foreground">
            <T>Add a project in the sidebar to view its conversation node graph.</T>
          </p>
        </div>
      </SidebarInset>
    );
  }

  return <ProjectNodeGraphView group={group} threads={threads} />;
}
