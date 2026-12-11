import { createFileRoute } from "@tanstack/react-router";

import { PromptGraphView } from "~/components/projectGraph/ProjectNodeGraphView";
import { useSidebarProjectGroups } from "~/hooks/useSidebarProjectGroups";
import { useThreadShells } from "~/state/entities";

export const Route = createFileRoute("/_chat/prompt-graph")({
  component: PromptGraphRoute,
});

function PromptGraphRoute() {
  const groups = useSidebarProjectGroups();
  const threads = useThreadShells();
  return <PromptGraphView groups={groups} threads={threads} />;
}
