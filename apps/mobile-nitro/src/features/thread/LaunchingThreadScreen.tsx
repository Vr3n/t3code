import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts";
import {
  buildThreadFeed,
  type LocalThreadMessage,
} from "@t3tools/client-runtime/work-log/thread-feed";
import { msg } from "gt-i18n";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";
import {
  createListDataSource,
  List,
  type ListItem,
  type ListRenderers,
  Text,
  View,
} from "nitro-ui-renderer";
import { useEffect, useMemo, useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import type { QueuedNewChat } from "../../state/threadOutbox.ts";
import { KeyboardInset } from "../../ui/KeyboardInset.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useSafeArea } from "../../ui/safeArea.ts";
import { useTheme } from "../../ui/theme.ts";
import { openPendingTask } from "../home/PendingTaskRow.tsx";
import { settingsTargetsAtom } from "../settings/EnvironmentPicker.tsx";
import { Composer } from "./Composer.tsx";
import { useThreadContentInsets } from "./embedWidth.ts";
import {
  type TimelineActions,
  TimelineContext,
  TimelineEntry,
  type TimelineRow,
} from "./Timeline.tsx";
import { WorktreePreparingHeader } from "./WorktreeSetupCard.tsx";

/** A new thread's first message as a local feed message, shown until the server's copy loads. */
export function launchMessage(chat: QueuedNewChat): LocalThreadMessage {
  return {
    id: chat.messageId,
    role: "user",
    text: chat.text,
    context: chat.context,
    streaming: false,
    createdAt: chat.createdAt,
    updatedAt: chat.createdAt,
  };
}

type Rows = {
  message: TimelineRow;
  preparing: null;
  failure: { readonly chat: QueuedNewChat; readonly environmentLabel: string | null };
};

const renderers = {
  message: ({ item }: { readonly item: { readonly data: TimelineRow } }) => (
    <TimelineEntry row={item.data} />
  ),
  preparing: () => <WorktreePreparingHeader />,
  failure: ({ item }: { readonly item: { readonly data: Rows["failure"] } }) => (
    <LaunchFailure {...item.data} />
  ),
} satisfies ListRenderers<Rows>;

const noop = () => {};

/**
 * The thread while the outbox still holds the chat that creates it: its first message, the setup
 * placeholder and the composer, laid out as the thread draws them. The thread's detail subscribes
 * only once the server has it.
 */
export function LaunchingThreadScreen(props: {
  readonly threadRef: ScopedThreadRef;
  readonly chat: QueuedNewChat;
  readonly message: LocalThreadMessage;
  readonly title: string;
  readonly subtitle: string;
}) {
  const { threadRef, chat, message } = props;
  const theme = useTheme();
  const m = useMessages();
  const insets = useSafeArea("bottom");
  const contentSides = useThreadContentInsets();
  const environmentLabel =
    useAtomValue(
      settingsTargetsAtom,
      (targets) => targets.find((entry) => entry.environmentId === threadRef.environmentId)?.label,
    ) ?? null;
  const projectTitle = props.subtitle || chat.projectTitle;
  const [rows] = useState(() => createListDataSource<Rows>());
  const actions = useMemo<TimelineActions>(
    () => ({
      threadRef,
      workspaceRoot: null,
      canQuote: false,
      onQuote: noop,
      copyWorkRow: noop,
      toggleRow: noop,
      toggleGroup: noop,
      toggleFold: noop,
      loadEarlier: noop,
    }),
    [threadRef],
  );

  // The native List owns its rows outside React.
  useEffect(() => {
    const [entry] = buildThreadFeed([], { anchoredMessages: [message] });
    const listed: Array<ListItem<Rows>> = [];
    if (entry !== undefined) {
      listed.push({
        type: "message",
        key: entry.id,
        data: { entry, expandedRowIds: [], showAssistantMeta: false, compactionActive: false },
      });
    }
    if (chat.failure !== undefined) {
      listed.push({ type: "failure", key: "failure", data: { chat, environmentLabel } });
    } else if (chat.workspaceMode === "worktree") {
      listed.push({ type: "preparing", key: `worktree-setup:${threadRef.threadId}`, data: null });
    }
    rows.replaceData(listed);
  }, [rows, message, chat, environmentLabel, threadRef.threadId]);

  return (
    <TimelineContext.Provider value={actions}>
      <KeyboardInset anchorsToEnd layout={{ flex: 1 }} style={{ background: theme.screen }}>
        <NavigationBar
          minimization="automatic"
          title={{
            text: props.title || chat.title,
            subtitle:
              environmentLabel === null ? projectTitle : `${projectTitle} · ${environmentLabel}`,
          }}
        />
        <List
          dataSource={rows}
          renderers={renderers}
          estimatedItemSize={140}
          contentPadding={{
            left: contentSides.left,
            right: contentSides.right,
            top: 8,
            bottom: 12,
          }}
          layout={{ flex: 1 }}
        />
        <Composer
          threadRef={threadRef}
          bottomInset={insets.bottom}
          onSend={async () => m(msg("Starting the thread…"))}
        />
      </KeyboardInset>
    </TimelineContext.Provider>
  );
}

function LaunchFailure(props: {
  readonly chat: QueuedNewChat;
  readonly environmentLabel: string | null;
}) {
  const theme = useTheme();
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const open = async () => {
    const task = { ...props.chat, key: `pending-task:${props.chat.messageId}` };
    if (await openPendingTask(task, props.environmentLabel)) navigation.goBack();
  };
  return (
    <Pressable onPress={() => void open()}>
      <View layout={{ paddingLeft: 56, paddingRight: 16, paddingTop: 8, gap: 2 }}>
        <Text fontSize={13} fontWeight="medium" color={theme.danger} textAlign="end">
          {m(msg("Could not start thread"))}
        </Text>
        <Text fontSize={12} color={theme.secondary} textAlign="end" numberOfLines={0}>
          {props.chat.failure}
        </Text>
        <Text fontSize={12} color={theme.secondary} textAlign="end">
          {m(msg("Tap to retry or delete."))}
        </Text>
      </View>
    </Pressable>
  );
}
