import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { RunId, ScopedThreadRef } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { BotIcon, CheckIcon, GitForkIcon, UserIcon } from "lucide-react";
import { useState } from "react";

import { newThreadId } from "~/lib/utils";
import {
  useAssistantMessageText,
  useTimelineVisibleTurnItems,
  waitForThreadShell,
} from "~/state/entities";
import { threadEnvironment, useEnvironmentThread } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";

interface ForkableTurnEntry {
  readonly itemId: string;
  readonly runId: RunId;
  readonly role: "user" | "assistant";
  readonly userText: string | null;
}

function ForkableTurnRow(props: {
  readonly threadRef: ScopedThreadRef;
  readonly entry: ForkableTurnEntry;
  readonly turnIndex: number;
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly onDoubleClick: () => void;
}) {
  const assistantText = useAssistantMessageText(
    props.entry.role === "assistant" ? props.threadRef : null,
    props.entry.role === "assistant" ? props.entry.itemId : undefined,
  );
  const rawText =
    props.entry.role === "user" ? (props.entry.userText ?? "") : (assistantText ?? "");
  const preview = rawText.trim().replace(/\s+/g, " ") || "…";

  return (
    <button
      type="button"
      onClick={props.onSelect}
      onDoubleClick={props.onDoubleClick}
      className={cn(
        "flex w-full cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 text-left transition-colors",
        props.selected
          ? "border-primary bg-primary/8 ring-1 ring-primary/40"
          : "border-border/70 bg-card/60 hover:border-border hover:bg-accent/50",
      )}
    >
      <span
        className={cn(
          "mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border",
          props.entry.role === "user"
            ? "border-border bg-muted/60 text-foreground"
            : "border-primary/30 bg-primary/10 text-primary",
        )}
      >
        {props.entry.role === "user" ? (
          <UserIcon className="size-3.5" aria-hidden />
        ) : (
          <BotIcon className="size-3.5" aria-hidden />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-foreground">
            {props.entry.role === "user" ? <T>Prompt</T> : <T>Agent reply</T>}
          </span>
          <span className="text-2xs text-muted-foreground tabular-nums">
            #{props.turnIndex + 1}
          </span>
          {props.selected ? (
            <CheckIcon className="ml-auto size-3.5 shrink-0 text-primary" aria-hidden />
          ) : null}
        </div>
        <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">{preview}</p>
      </div>
    </button>
  );
}

export function ForkFromNodeDialog(props: {
  readonly open: boolean;
  readonly sourceThread: EnvironmentThreadShell | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onForkCreated: (targetRef: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const sourceThread = props.sourceThread;
  const sourceRef = sourceThread
    ? scopeThreadRef(sourceThread.environmentId, sourceThread.id)
    : null;

  const threadState = useEnvironmentThread(
    sourceThread?.environmentId ?? null,
    sourceThread?.id ?? null,
  );
  const visibleItems = useTimelineVisibleTurnItems(sourceRef);
  const forkThreadFromRun = useAtomCommand(threadEnvironment.forkFromRun, {
    reportFailure: false,
  });

  const forkableEntries: ForkableTurnEntry[] = [];
  for (const projected of visibleItems) {
    const item = projected.item;
    if (item.runId === null) continue;
    if (item.type === "user_message") {
      forkableEntries.push({
        itemId: String(item.id),
        runId: item.runId,
        role: "user",
        userText: item.text,
      });
    } else if (item.type === "assistant_message") {
      forkableEntries.push({
        itemId: String(item.id),
        runId: item.runId,
        role: "assistant",
        userText: null,
      });
    }
  }

  const defaultEntry = forkableEntries.at(-1) ?? null;
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [customTitle, setCustomTitle] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const activeEntry =
    forkableEntries.find((entry) => entry.itemId === selectedItemId) ?? defaultEntry;
  const isLoadingThread =
    sourceThread !== null &&
    threadState.status !== "deleted" &&
    Option.isNone(threadState.error) &&
    Option.isNone(threadState.data) &&
    forkableEntries.length === 0;

  const resetLocalState = () => {
    setSelectedItemId(null);
    setCustomTitle("");
    setErrorMessage(null);
    setSubmitting(false);
  };

  const handleConfirm = async (overrideEntry?: ForkableTurnEntry) => {
    const entry = overrideEntry ?? activeEntry;
    if (!sourceThread || !entry || submitting) return;
    setSubmitting(true);
    setErrorMessage(null);

    const targetThreadId = newThreadId();
    const targetThreadRef = scopeThreadRef(sourceThread.environmentId, targetThreadId);
    const trimmedTitle = customTitle.trim();
    const title =
      trimmedTitle.length > 0 ? trimmedTitle : m(msg`${{ title: sourceThread.title }} fork`);

    const result = await forkThreadFromRun({
      environmentId: sourceThread.environmentId,
      input: {
        sourceThreadId: sourceThread.id,
        targetThreadId,
        runId: entry.runId,
        title,
      },
    });

    if (result._tag === "Failure") {
      setSubmitting(false);
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        setErrorMessage(thrownErrorMessage(error, m) ?? m(msg("Failed to fork this response.")));
      }
      return;
    }

    const ready = await waitForThreadShell(targetThreadRef);
    setSubmitting(false);
    if (!ready) {
      setErrorMessage(
        m(msg("The fork was created, but its thread data did not reach this client yet.")),
      );
      return;
    }

    resetLocalState();
    props.onOpenChange(false);
    props.onForkCreated(targetThreadRef);
  };

  return (
    <Dialog
      open={props.open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) resetLocalState();
        props.onOpenChange(nextOpen);
      }}
    >
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <span className="flex items-center gap-2">
              <GitForkIcon className="size-4 text-primary" aria-hidden />
              <T>Fork from conversation</T>
            </span>
          </DialogTitle>
          <DialogDescription>
            {sourceThread ? (
              <T>
                Choose which prompt or agent reply in "<Var>{sourceThread.title}</Var>" to branch a
                new node from.
              </T>
            ) : (
              <T>Choose which prompt or agent reply to branch from.</T>
            )}
          </DialogDescription>
        </DialogHeader>

        <DialogPanel>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
              <T>Fork title</T>
            </label>
            <Input
              value={customTitle}
              onChange={(event) => setCustomTitle(event.target.value)}
              placeholder={sourceThread ? gt`${sourceThread.title} fork` : gt`New fork title`}
              disabled={submitting}
            />
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">
                <T>Branch point (prompts & replies)</T>
              </span>
              {forkableEntries.length > 0 ? (
                <span className="text-2xs text-muted-foreground tabular-nums">
                  {forkableEntries.length}
                </span>
              ) : null}
            </div>

            {isLoadingThread ? (
              <div className="flex items-center justify-center gap-2 rounded-lg border border-border/60 py-8 text-xs text-muted-foreground">
                <Spinner size="xs" />
                <T>Loading conversation turns…</T>
              </div>
            ) : forkableEntries.length === 0 || sourceRef === null ? (
              <div className="rounded-lg border border-dashed border-border/70 px-4 py-6 text-center text-xs text-muted-foreground">
                <T>
                  This thread has no completed prompts or replies yet. Send a message first before
                  forking.
                </T>
              </div>
            ) : (
              <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
                {forkableEntries.map((entry, index) => (
                  <ForkableTurnRow
                    key={entry.itemId}
                    threadRef={sourceRef}
                    entry={entry}
                    turnIndex={index}
                    selected={activeEntry?.itemId === entry.itemId}
                    onSelect={() => setSelectedItemId(entry.itemId)}
                    onDoubleClick={() => void handleConfirm(entry)}
                  />
                ))}
              </div>
            )}
          </div>

          {errorMessage ? (
            <p className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {errorMessage}
            </p>
          ) : null}
        </DialogPanel>

        <DialogFooter>
          <DialogClose render={<Button variant="ghost" disabled={submitting} />}>
            <T>Cancel</T>
          </DialogClose>
          <Button
            data-slot="dialog-action"
            disabled={!activeEntry || submitting}
            onClick={() => void handleConfirm()}
          >
            {submitting ? <Spinner size="xs" /> : <GitForkIcon className="size-3.5" aria-hidden />}
            <T>Create fork</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
