import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ArrowUpRightIcon, SplitIcon, XIcon } from "lucide-react";

import { ComposerHandleContext } from "~/composerHandleContext";
import type { SideChatParentPanel } from "~/lib/sideChatPane";
import { useEnvironmentThread } from "~/state/threads";
import { buildThreadRouteParams } from "~/threadRoutes";
import ChatView from "../ChatView";
import { useOpenThreadFamily } from "../ThreadRouteView";
import { BackgroundThreadContext } from "../chat/backgroundThread";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export function ProjectGraphChatPanel(props: {
  readonly thread: EnvironmentThreadShell;
  readonly parentThread: EnvironmentThreadShell | null;
  readonly onSelectThread: (ref: ScopedThreadRef) => void;
  readonly onRequestFork: (thread: EnvironmentThreadShell) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { thread, parentThread } = props;
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);

  useOpenThreadFamily(threadRef, false);
  useEnvironmentThread(thread.environmentId, thread.id);

  const embeddedPanel: SideChatParentPanel = {
    hostRef: threadRef,
    openToolDiff: () => {},
    runShellCommand: () => {},
  };

  return (
    <aside
      aria-label={gt`Selected chat`}
      className="flex h-full w-full flex-col border-l border-border/80 bg-background md:w-[500px] lg:w-[560px] shrink-0"
    >
      <div className="flex h-[52px] shrink-0 items-center gap-2 border-b border-border/80 px-3">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-medium text-foreground">{thread.title}</h2>
          {parentThread ? (
            <button
              type="button"
              onClick={() =>
                props.onSelectThread(scopeThreadRef(parentThread.environmentId, parentThread.id))
              }
              className="mt-0.5 flex max-w-full cursor-pointer items-center gap-1 truncate text-2xs text-muted-foreground hover:text-foreground"
            >
              <SplitIcon className="size-3 shrink-0" aria-hidden />
              <span className="truncate">
                <T>Forked from</T> {parentThread.title}
              </span>
            </button>
          ) : null}
        </div>

        <SharedTooltipTrigger
          render={
            <Button
              size="xs"
              variant="outline"
              onClick={() => props.onRequestFork(thread)}
              aria-label={gt`Fork from a prompt or reply`}
            />
          }
          label={gt`Choose a prompt or reply to fork from`}
          side="bottom"
        >
          <SplitIcon className="size-3" aria-hidden />
          <T>Fork</T>
        </SharedTooltipTrigger>

        <SharedTooltipTrigger
          render={
            <Button
              size="xs"
              variant="ghost"
              onClick={() =>
                void navigate({
                  to: "/$environmentId/$threadId",
                  params: buildThreadRouteParams(threadRef),
                })
              }
              aria-label={gt`Open in full chat`}
            />
          }
          label={gt`Open in full chat`}
          side="bottom"
        >
          <ArrowUpRightIcon className="size-3.5" aria-hidden />
          <T>Open</T>
        </SharedTooltipTrigger>

        <SharedTooltipTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost-muted"
              onClick={props.onClose}
              aria-label={gt`Close chat panel`}
            />
          }
          label={gt`Close`}
          side="bottom"
        >
          <XIcon className="size-3.5" aria-hidden />
        </SharedTooltipTrigger>
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden">
        <BackgroundThreadContext value>
          <ComposerHandleContext value={null}>
            <ChatView
              environmentId={thread.environmentId}
              threadId={thread.id}
              routeKind="server"
              embedded={embeddedPanel}
            />
          </ComposerHandleContext>
        </BackgroundThreadContext>
      </div>
    </aside>
  );
}
