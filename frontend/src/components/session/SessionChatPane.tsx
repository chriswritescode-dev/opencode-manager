import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowDown, X } from "lucide-react";
import { repoQueryOptions } from "@/lib/repoQuery";
import { MessageThread } from "@/components/message/MessageThread";
import { PromptInput, type PromptInputHandle } from "@/components/message/PromptInput";
import { FloatingTTSButton } from "@/components/message/FloatingTTSButton";
import { MessageSkeleton } from "@/components/message/MessageSkeleton";
import { NotFoundState } from "@/components/ui/not-found-state";
import { FetchError } from "@/api/fetchWrapper";
import { useSession, useInterruptSession, useUpdateSession, useCreateSession } from "@/hooks/useOpenCode";
import { useSessionTranscript } from "@/hooks/useSessionTranscript";
import { useAutoOpenWalkthrough } from "@/hooks/useAutoOpenWalkthrough";
import { useSSE } from "@/hooks/useSSE";
import { useUIState } from "@/stores/uiStateStore";
import { useSettings } from "@/hooks/useSettings";
import { useModelSelection } from "@/hooks/useModelSelection";
import { useShortcutActions, ShortcutScopeContext } from "@/contexts/keyboard-shortcuts-context";
import { useSettingsDialog } from "@/hooks/useSettingsDialog";
import { useAutoScroll } from "@/hooks/useAutoScroll";
import { useMobile } from "@/hooks/useMobile";
import { useVisualViewport } from "@/hooks/useVisualViewport";
import { useTTS } from "@/hooks/useTTS";
import { getAssistantText, getLatestPlayableAssistantMessage, useAutoPlayLastResponse } from "@/hooks/useAutoPlayLastResponse";
import { exportSession, downloadMarkdown } from "@/lib/exportSession";
import { copyTextToClipboard } from "@/lib/clipboard";
import { getMessagesContentVersion } from "@/pages/sessionContentVersion";
import { useSpeakVisibleMessages } from "@/hooks/useSpeakVisibleMessages";
import { showToast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { compactSession, forkSession, listSessionMessages } from "@/api/opencode";
import { isLocalOpenCodeServer } from "@/contexts/opencode-server-context";
import { useOpenCodeServerStatuses } from "@/hooks/useOpenCodeServers";
import { serverScopedKey } from "@/lib/serverScope";
import { useSessionStatus } from "@/stores/sessionStatusStore";
import type { PageCommandActions } from "@/lib/builtinCommands";
import { useRedoMessage, useUndoMessage } from "@/hooks/useUndoMessage";
import { usePermissions, useForms } from "@/contexts/event-context";
import { SessionTranscriptContext, type SessionTranscriptSnapshot } from "@/contexts/session-transcript-context";
import type { FormInfo, SessionMessageInfo } from "@opencode-manager/shared/opencode";
import { formatOpenCodeModelRef } from "@opencode-manager/shared/opencode";
import { FormPrompt } from "@/components/session/FormPrompt";
import { clearFormDraft } from "@/lib/formDrafts";
import { MinimizedFormIndicator } from "@/components/session/MinimizedFormIndicator";
import { SessionSendErrorBanner } from "@/components/session/SessionSendErrorBanner";
import { ReconnectingBanner } from "@/components/session/ReconnectingBanner";
import { BackgroundWorkBar } from "@/components/session/BackgroundWorkBar";
import { SessionGoalBar } from "@/components/session/SessionGoalBar";
import { SideQuestionDialog } from "@/components/session/SideQuestionDialog";
import { SessionMessagePickerDialog } from "@/components/session/SessionMessagePickerDialog";
import type { WalkthroughSource } from "@opencode-manager/shared/schemas";
import { OpenCodeServerProvider } from "@/contexts/OpenCodeServerContext";

const OLDER_HISTORY_SCROLL_THRESHOLD_PX = 200

const PENDING_ACTION_SYNC_INTERVAL_MS = 30000
const PROMPT_OVERLAY_CLEARANCE_PX = 16

function isSessionNotFoundError(cause: unknown): boolean {
  return cause instanceof FetchError && (cause.statusCode === 400 || cause.statusCode === 404)
}

function applyRevertBoundary(
  messages: SessionMessageInfo[],
  revertMessageID: string | undefined,
): SessionMessageInfo[] {
  if (!revertMessageID) return messages
  const revertIndex = messages.findIndex((message) => message.id === revertMessageID)
  if (revertIndex < 0) return messages
  return messages.slice(0, revertIndex)
}

async function fetchCompleteSessionHistory(sessionID: string, serverId?: string): Promise<SessionMessageInfo[]> {
  const pagesNewestFirst: SessionMessageInfo[][] = []
  const seenIds = new Set<string>()
  const seenCursors = new Set<string>()
  let cursor: string | undefined

  for (;;) {
    const page = await listSessionMessages(sessionID, cursor === undefined ? {} : { cursor }, serverId)
    const older = page.messages.filter((message) => !seenIds.has(message.id))
    for (const message of older) seenIds.add(message.id)
    pagesNewestFirst.push(older)

    if (!page.nextCursor || seenCursors.has(page.nextCursor)) return pagesNewestFirst.reverse().flat()
    seenCursors.add(page.nextCursor)
    cursor = page.nextCursor
  }
}

export interface SessionChatPaneProps {
  sessionId: string
  serverId: string
  directory?: string
  repoId: number
  shortcutScope: 'page' | 'pane'
  reportsVisibility: boolean
  autoPlayResponses: boolean
  autoOpenWalkthrough: boolean
  onOpenSession: (sessionId: string) => void
  onFileClick?: (filePath: string) => void
  onOpenWalkthrough?: (source?: WalkthroughSource) => void
  routeCommandActions: Pick<PageCommandActions, 'showSessions' | 'showMcp' | 'showSkills' | 'showWalkthrough'>
  onSessionTitleChange?: (title: string) => void
}

export function SessionChatPane(props: SessionChatPaneProps) {
  return (
    <OpenCodeServerProvider serverId={props.serverId}>
      <SessionChatPaneContent {...props} />
    </OpenCodeServerProvider>
  )
}

function SessionChatPaneContent({
  sessionId,
  serverId,
  directory,
  repoId,
  shortcutScope,
  reportsVisibility,
  autoPlayResponses,
  autoOpenWalkthrough,
  onOpenSession,
  onFileClick,
  onOpenWalkthrough,
  routeCommandActions,
  onSessionTitleChange,
}: SessionChatPaneProps) {
  const isRemoteServer = !isLocalOpenCodeServer(serverId);
  const rootRef = useRef<HTMLDivElement>(null);
  const messageContainerRef = useRef<HTMLDivElement>(null);
  const [messageContainer, setMessageContainer] = useState<HTMLDivElement | null>(null);
  const promptInputRef = useRef<PromptInputHandle>(null);
  const [showScrollButton, setShowScrollButton] = useState(false);
  const [hasPromptContent, setHasPromptContent] = useState(false);
  const [hasComposerSuggestions, setHasComposerSuggestions] = useState(false);
  const [isVoiceConversationActive, setIsVoiceConversationActive] = useState(false);
  const [minimizedFormId, setMinimizedFormId] = useState<string | null>(null);
  const [sideQuestion, setSideQuestion] = useState<{ id: number; question: string } | null>(null);
  const [messagePickerMode, setMessagePickerMode] = useState<'fork' | 'timeline' | null>(null);
  const [forkPickerMessages, setForkPickerMessages] = useState<SessionMessageInfo[] | null>(null);
  const [forkPickerLoading, setForkPickerLoading] = useState(false);

  const { preferences, updateSettings } = useSettings();
  const { open: openSettings, openTab: openSettingsTab } = useSettingsDialog();
  const isMobile = useMobile();
  const { keyboardHeight } = useVisualViewport();
  const inputBottomOffset = isMobile ? keyboardHeight : 0;
  const promptOverlayObserverRef = useRef<ResizeObserver | null>(null);
  const [promptOverlayHeight, setPromptOverlayHeight] = useState(112);

  const promptOverlayRef = useCallback((el: HTMLDivElement | null) => {
    promptOverlayObserverRef.current?.disconnect();
    promptOverlayObserverRef.current = null;
    if (!el) {
      setPromptOverlayHeight(0);
      return;
    }
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) {
        setPromptOverlayHeight(entry.contentRect.height);
      }
    });
    observer.observe(el);
    promptOverlayObserverRef.current = observer;
  }, []);

  const { data: repo, isLoading: repoLoading } = useQuery({
    ...repoQueryOptions(repoId),
    enabled: !isRemoteServer,
  });

  const { data: session, isLoading: sessionLoading, error: sessionQueryError } = useSession(
    sessionId,
    directory,
  );

  const resolvedDirectory = session?.location.directory;

  const { isConnected, isReconnecting } = useSSE(directory, sessionId, { reportVisibility: reportsVisibility });
  const { statusById } = useOpenCodeServerStatuses({ enabled: isRemoteServer });
  const remoteServerConnected = statusById[serverId]?.connected === true;
  const streamConnected = isRemoteServer ? isConnected && remoteServerConnected : isConnected;
  const streamReconnecting = isRemoteServer ? isReconnecting || !remoteServerConnected : isReconnecting;

  const {
    messages: transcriptMessages,
    pending: pendingPrompts,
    status: transcriptStatus,
    isLoading: messagesLoading,
    fetchOlder,
    hasOlder,
  } = useSessionTranscript(sessionId, directory ?? '');

  const messages = useMemo(
    () => applyRevertBoundary(transcriptMessages, session?.revert?.messageID),
    [transcriptMessages, session?.revert?.messageID],
  );

  const transcriptSnapshot = useMemo<SessionTranscriptSnapshot>(
    () => ({ messages, pending: pendingPrompts, status: transcriptStatus }),
    [messages, pendingPrompts, transcriptStatus],
  );

  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  const revertMessageID = session?.revert?.messageID;

  useEffect(() => {
    if (messagePickerMode !== 'fork' || !sessionId) return;
    let cancelled = false;
    setForkPickerLoading(true);
    setForkPickerMessages(null);
    fetchCompleteSessionHistory(sessionId, serverId)
      .then((history) => {
        if (cancelled) return;
        setForkPickerMessages(applyRevertBoundary(history, revertMessageID));
      })
      .catch(() => {
        if (cancelled) return;
        showToast.error('Failed to load messages');
        setMessagePickerMode(null);
      })
      .finally(() => {
        if (cancelled) return;
        setForkPickerLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [messagePickerMode, sessionId, revertMessageID, serverId]);

  const messagesContentVersion = useMemo(() => getMessagesContentVersion(messages), [messages]);
  const isTranscriptLoading = repoLoading || sessionLoading || messagesLoading;

  const attachMessageContainer = useCallback((element: HTMLDivElement | null) => {
    messageContainerRef.current = element;
    setMessageContainer(element);
  }, []);

  const { scrollToBottom, scrollByUser } = useAutoScroll({
    container: messageContainer,
    messages,
    sessionId,
    contentVersion: messagesContentVersion,
    isContentReady: !isTranscriptLoading,
    onScrollStateChange: setShowScrollButton
  });

  const handleMessageScroll = useCallback((event: React.UIEvent<HTMLDivElement>) => {
    if (!hasOlder || !fetchOlder) return
    if (event.currentTarget.scrollTop > OLDER_HISTORY_SCROLL_THRESHOLD_PX) return
    void fetchOlder().catch(() => undefined)
  }, [fetchOlder, hasOlder]);
  const interruptSession = useInterruptSession();
  const { mutateAsync: updateSessionAsync } = useUpdateSession(directory);
  const { mutateAsync: createSessionAsync } = useCreateSession(directory);
  const modelSelectionSession = useMemo(
    () => ({ id: sessionId, agent: session?.agent, model: session?.model }),
    [sessionId, session?.agent, session?.model],
  );
  const { modelRef } = useModelSelection(directory, modelSelectionSession);
  const beginCompaction = useSessionStatus((state) => state.beginCompaction);
  const endCompaction = useSessionStatus((state) => state.endCompaction);
  const isEditingMessage = useUIState((state) => state.editingMessageSessionId === sessionId);
  const { isEnabled: ttsEnabled } = useTTS();
  const { syncForSession: syncPermissionsForSession } = usePermissions();
  const { getForSession: getFormForSession, reply: replyToForm, cancel: cancelForm, syncForSession: syncFormsForSession, forgetPendingActionsForSession } = useForms();
  const currentForm = getFormForSession(sessionId);
  const minimizedForm = currentForm && currentForm.id === minimizedFormId ? currentForm : null;
  const isFormOpen = !!currentForm && !minimizedForm;
  const isFormSheetOpen = isMobile && isFormOpen;

  useEffect(() => {
    if (!isSessionNotFoundError(sessionQueryError)) return;
    forgetPendingActionsForSession(sessionId);
  }, [sessionId, sessionQueryError, forgetPendingActionsForSession]);

  useEffect(() => {
    if (session?.title) onSessionTitleChange?.(session.title);
  }, [session?.title, onSessionTitleChange]);

  const lastAssistantMessage = messages.filter(m => m.type === 'assistant').at(-1);
  const lastAssistantText = getAssistantText(lastAssistantMessage);
  const latestPlayableAssistant = useMemo(() => getLatestPlayableAssistantMessage(messages), [messages]);

  const isSessionActive = useMemo(() => {
    if (transcriptStatus !== 'idle') return true
    if (lastAssistantMessage && lastAssistantMessage.time.completed === undefined) return true
    return false
  }, [lastAssistantMessage, transcriptStatus])
  const hasIncompleteMessages = lastAssistantMessage ? lastAssistantMessage.time.completed === undefined : false;
  const isStreamingResponse = hasIncompleteMessages && isSessionActive;

  useAutoPlayLastResponse({
    sessionId,
    lastAssistantMessage,
    lastAssistantText,
    enabled: autoPlayResponses && !isVoiceConversationActive,
  });

  useAutoOpenWalkthrough({
    sessionId,
    messages,
    enabled: autoOpenWalkthrough,
    loading: messagesLoading,
    onOpen: onOpenWalkthrough ?? (() => undefined),
  });

  const handleMinimizeForm = useCallback((form: FormInfo) => {
    setMinimizedFormId(form.id)
  }, [])

  const handleRestoreForm = useCallback(() => {
    setMinimizedFormId(null)
  }, [])

  const handleDismissMinimizedForm = useCallback(async () => {
    if (!minimizedFormId) return
    try {
      await cancelForm(minimizedFormId)
      clearFormDraft(minimizedFormId)
      setMinimizedFormId(null)
    } catch {
      showToast.error('Failed to dismiss form')
    }
  }, [cancelForm, minimizedFormId])

  const syncPendingActionsForSession = useCallback(async () => {
    if (!directory) return
    await Promise.all([
      syncPermissionsForSession(directory, sessionId, serverId),
      syncFormsForSession(directory, sessionId, serverId),
    ])
  }, [directory, sessionId, serverId, syncPermissionsForSession, syncFormsForSession])

  useQuery({
    queryKey: serverScopedKey(['opencode', 'pending-actions', sessionId, directory], serverId),
    queryFn: async () => {
      await syncPendingActionsForSession()
      return null
    },
    enabled: !!directory,
    refetchOnMount: 'always',
    refetchOnReconnect: true,
    refetchOnWindowFocus: true,
    refetchInterval: !isConnected && (isSessionActive || hasIncompleteMessages) ? PENDING_ACTION_SYNC_INTERVAL_MS : false,
    retry: false,
  })

  const handleNewSession = useCallback(async () => {
    try {
      const newSession = await createSessionAsync({ agent: undefined });
      if (newSession?.id) {
        onOpenSession(newSession.id);
      }
    } catch {
      showToast.error('Failed to create new session');
    }
  }, [createSessionAsync, onOpenSession]);

  const { mutateAsync: undoMessageAsync } = useUndoMessage({
    sessionId,
    directory,
    onSuccess: (restoredPrompt) => promptInputRef.current?.setPromptValue(restoredPrompt),
  });
  const { mutateAsync: redoMessageAsync } = useRedoMessage({
    sessionId,
    directory,
  });

  const handleCompact = useCallback(async () => {
    if (!sessionId) return;

    const toastId = `compact-${sessionId}`;
    showToast.loading('Compacting session...', { id: toastId });
    beginCompaction(sessionId);

    try {
      await compactSession(sessionId, serverId);
      showToast.success('Compaction requested', { id: toastId });
    } catch (error) {
      showToast.error(`Compact failed: ${error instanceof Error ? error.message : 'Unknown error'}`, { id: toastId });
      endCompaction(sessionId);
    }
  }, [sessionId, serverId, beginCompaction, endCompaction]);

  const handleUndo = useCallback(async () => {
    if (!sessionId) return;
    const lastUserMessage = [...messagesRef.current].reverse().find((message) => message.type === 'user');
    if (!lastUserMessage || lastUserMessage.type !== 'user') return;
    try {
      await undoMessageAsync({
        messageID: lastUserMessage.id,
        messageContent: lastUserMessage.text,
      });
    } catch {
    }
  }, [sessionId, undoMessageAsync]);

  const handleRedo = useCallback(async () => {
    if (!sessionId) return;
    try {
      await redoMessageAsync();
    } catch {
    }
  }, [sessionId, redoMessageAsync]);

  const openForkPicker = useCallback(() => setMessagePickerMode('fork'), []);

  const handleForkAtMessage = useCallback(async (messageID?: string) => {
    if (!sessionId) return;
    try {
      const forkedSession = await forkSession(sessionId, messageID, serverId);
      if (forkedSession?.id) {
        setMessagePickerMode(null);
        onOpenSession(forkedSession.id);
        if (messageID) {
          const chosenMessage = forkPickerMessages?.find((message) => message.id === messageID);
          if (chosenMessage?.type === 'user') {
            promptInputRef.current?.setPromptValue(chosenMessage.text);
          }
        }
        showToast.success('Session forked');
      }
    } catch (error) {
      showToast.error(`Fork failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }, [sessionId, forkPickerMessages, onOpenSession, serverId]);

  const openTimelinePicker = useCallback(() => setMessagePickerMode('timeline'), []);

  const handleJumpToMessage = useCallback((messageID?: string) => {
    setMessagePickerMode(null);
    if (!messageID) return;
    const container = messageContainerRef.current;
    if (!container) return;
    const target = Array.from(
      container.querySelectorAll<HTMLElement>('[data-message-id]'),
    ).find((element) => element.dataset.messageId === messageID);
    target?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, []);

  const handleOpenModelDialog = useCallback(() => {
    promptInputRef.current?.openModelPicker();
  }, [])

  const handleInterruptSession = () => {
    interruptSession.mutate(sessionId);
  };

  const renameSession = useCallback(async (title: string) => {
    await updateSessionAsync({ sessionID: sessionId, title: title.trim() });
  }, [sessionId, updateSessionAsync]);

  const handleRenameSession = useCallback(async (title: string) => {
    const trimmedTitle = title.trim();
    try {
      await renameSession(title);
      if (!trimmedTitle) {
        showToast.success('Session title regenerated');
      }
    } catch (error) {
      showToast.error(`Rename failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }, [renameSession]);

  const handleChildSessionClick = useCallback((childSessionId: string) => {
    onOpenSession(childSessionId);
  }, [onOpenSession]);

  const handleToggleDetails = useCallback(() => {
    const newValue = !preferences?.expandToolCalls
    updateSettings({ expandToolCalls: newValue })
    showToast.success(newValue ? 'Tool details expanded' : 'Tool details collapsed')
  }, [preferences?.expandToolCalls, updateSettings]);

  const buildSessionExport = useCallback(async () => {
    if (!session || !sessionId) {
      throw new Error('No session data to export')
    }
    const history = await fetchCompleteSessionHistory(sessionId, serverId)
    return exportSession(
      applyRevertBoundary(history, session.revert?.messageID),
      session,
    )
  }, [session, sessionId, serverId]);

  const handleExportSession = useCallback(async () => {
    const result = await buildSessionExport().catch((cause: unknown) => {
      showToast.error(
        cause instanceof Error && cause.message === 'No session data to export'
          ? cause.message
          : 'Failed to export session',
      )
      return null
    })
    if (!result) return

    const { filename, content } = result
    if (await downloadMarkdown(content, filename)) {
      showToast.success(`Exported to ${filename}`)
    }
  }, [buildSessionExport]);

  const handleCopyTranscript = useCallback(async () => {
    const copied = await copyTextToClipboard(
      buildSessionExport().then((result) => result.content),
    )
    if (copied) {
      showToast.success('Session transcript copied')
    } else {
      showToast.error('Failed to copy session transcript')
    }
  }, [buildSessionExport]);

  const handleAskSideQuestion = useCallback((question: string) => {
    setSideQuestion({ id: Date.now(), question });
  }, []);

  const handleConnectProvider = useCallback(() => openSettingsTab('providers'), [openSettingsTab]);

  const commandActions = useMemo<PageCommandActions>(() => ({
    ...routeCommandActions,
    showModels: handleOpenModelDialog,
    newSession: handleNewSession,
    toggleDetails: handleToggleDetails,
    exportSession: handleExportSession,
    copyTranscript: handleCopyTranscript,
    compact: handleCompact,
    askSideQuestion: handleAskSideQuestion,
    renameSession: handleRenameSession,
    forkSession: openForkPicker,
    jumpToMessage: openTimelinePicker,
    undo: handleUndo,
    redo: handleRedo,
    showSettings: openSettings,
    connectProvider: handleConnectProvider,
  }), [
    routeCommandActions,
    handleOpenModelDialog,
    handleNewSession,
    handleToggleDetails,
    handleExportSession,
    handleCopyTranscript,
    handleCompact,
    handleAskSideQuestion,
    handleRenameSession,
    openForkPicker,
    openTimelinePicker,
    handleUndo,
    handleRedo,
    openSettings,
    handleConnectProvider,
  ]);

  const handleClearPrompt = useCallback(() => {
    promptInputRef.current?.clearPrompt()
  }, []);

  const scrollMessagesByHalfPage = useCallback((direction: 1 | -1) => {
    const container = messageContainerRef.current;
    if (!container) return;
    scrollByUser((direction * container.clientHeight) / 2);
  }, [scrollByUser]);

  const handleSpeakVisibleMessages = useSpeakVisibleMessages(
    messageContainerRef,
    messages,
    promptOverlayHeight + inputBottomOffset,
  );

  useShortcutActions({
    selectModel: handleOpenModelDialog,
    newSession: handleNewSession,
    compact: handleCompact,
    undo: handleUndo,
    redo: handleRedo,
    fork: openForkPicker,
    timeline: openTimelinePicker,
    exportSession: handleExportSession,
    toggleMode: () => promptInputRef.current?.cycleAgent(),
    variantCycle: () => promptInputRef.current?.cycleVariant(),
    favoriteCycle: () => promptInputRef.current?.cycleFavoriteModel(),
    submit: () => rootRef.current?.querySelector<HTMLButtonElement>('[data-submit-prompt]')?.click(),
    abort: isSessionActive ? handleInterruptSession : undefined,
    clearPrompt: handleClearPrompt,
    halfPageUp: () => scrollMessagesByHalfPage(-1),
    halfPageDown: () => scrollMessagesByHalfPage(1),
    speakVisible: handleSpeakVisibleMessages,
  }, 'page', shortcutScope === 'pane' ? { scopeRef: rootRef } : undefined);

  const handleUndoMessage = useCallback((restoredPrompt: string) => {
    promptInputRef.current?.setPromptValue(restoredPrompt)
  }, []);

  const composerTrailingAction = ttsEnabled && !isMobile && !isVoiceConversationActive
    ? !isFormSheetOpen && !hasPromptContent && !isSessionActive && latestPlayableAssistant
      ? (
        <FloatingTTSButton
          messageId={latestPlayableAssistant.messageId}
          content={latestPlayableAssistant.text}
          isScrolledUp={showScrollButton}
          onSpeakVisible={handleSpeakVisibleMessages}
        />
      )
      : null
    : undefined;

  if (isSessionNotFoundError(sessionQueryError)) {
    return <NotFoundState message="Session not found" fillContainer />;
  }

  const chatPane = (
    <div
      ref={rootRef}
      data-session-chat-pane
      tabIndex={shortcutScope === 'pane' ? -1 : undefined}
      className={cn(
        "relative flex h-full min-h-0 flex-1 flex-col overflow-hidden",
        shortcutScope === 'pane' && "outline-none",
      )}
    >
      <ReconnectingBanner key={sessionId} connected={streamConnected} />
      <div className="relative flex-1 min-w-0 overflow-hidden flex flex-col">
        <div key={sessionId} data-testid="session-message-scroll" ref={attachMessageContainer} onScroll={handleMessageScroll} className="flex-1 overflow-y-auto overflow-x-hidden overscroll-contain [mask-image:linear-gradient(to_bottom,transparent,black_16px,black)]" style={{ paddingBottom: promptOverlayHeight + inputBottomOffset + PROMPT_OVERLAY_CLEARANCE_PX }}>
          {isTranscriptLoading ? (
            <MessageSkeleton />
          ) : directory ? (
            <MessageThread
              sessionID={sessionId}
              directory={directory}
              repoFullPath={repo?.fullPath}
              repoLocalPath={repo?.localPath}
              messages={messages}
              pending={pendingPrompts}
              isSessionBusy={isSessionActive}
              onFileClick={isRemoteServer ? undefined : onFileClick}
              onChildSessionClick={handleChildSessionClick}
              onOpenWalkthrough={isRemoteServer ? undefined : onOpenWalkthrough}
              onUndoMessage={handleUndoMessage}
              model={modelRef ? formatOpenCodeModelRef(modelRef) : undefined}
            />
          ) : null}
        </div>
        {directory && !isEditingMessage && (
          <div
            data-testid="prompt-overlay"
            className={cn(
              "@container/composer absolute left-0 right-0 flex justify-center",
              isFormOpen ? "top-0 flex-col items-center justify-end pointer-events-none md:pt-3" : "border-t border-border/50 bg-background",
            )}
            style={{ bottom: inputBottomOffset }}
          >
            <div
              ref={promptOverlayRef}
              className={cn(
                "relative",
                isFormOpen && "pointer-events-auto",
                isFormSheetOpen
                  ? "flex w-full flex-1 min-h-0 flex-col"
                  : cn("w-full md:w-[94%] md:max-w-4xl", isFormOpen && "flex max-h-full min-h-0 flex-col"),
              )}
            >
              {!isFormSheetOpen && (
                <div className="absolute bottom-full right-[3%] md:right-0 mb-2 z-50 flex flex-col items-end gap-2">
                  {hasPromptContent && !isSessionActive && !hasComposerSuggestions && (
                    <button
                      onMouseDown={(e) => e.preventDefault()}
                      onTouchEnd={(e) => {
                        e.preventDefault()
                        handleClearPrompt()
                      }}
                      onClick={handleClearPrompt}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-destructive hover:bg-destructive/90 text-destructive-foreground border border-destructive/60 hover:border-destructive shadow-md shadow-destructive/30 hover:shadow-destructive/50 backdrop-blur-md transition-all duration-200 active:scale-95 hover:scale-105 ring-1 ring-destructive/20 hover:ring-destructive/40"
                      aria-label="Clear"
                    >
                      <X className="w-5 h-5" />
                      <span className="text-sm font-medium hidden sm:inline">Clear</span>
                    </button>
                  )}
                </div>
              )}
              {showScrollButton && !isFormSheetOpen && (
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={scrollToBottom}
                  className="absolute bottom-full left-1/2 -translate-x-1/2 z-50 h-8 flex items-center gap-1.5 rounded-t-lg border border-b-0 border-border/50 bg-background px-3 text-xs font-medium text-foreground transition-colors hover:bg-accent"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                  Back to latest
                </button>
              )}
              {minimizedForm && (
                <MinimizedFormIndicator
                  form={minimizedForm}
                  onRestore={handleRestoreForm}
                  onDismiss={handleDismissMinimizedForm}
                />
              )}
              {currentForm && !minimizedForm && (
                <FormPrompt
                  key={currentForm.id}
                  form={currentForm}
                  onReply={replyToForm}
                  onCancel={cancelForm}
                  onMinimize={() => handleMinimizeForm(currentForm)}
                  onAskSideQuestion={() => handleAskSideQuestion('')}
                />
              )}
              <div className={cn(isFormOpen && "bg-background", isFormSheetOpen && "shrink-0 px-[3%]")}>
                <div className={cn(!isFormSheetOpen && "px-[3%] md:px-0")}>
                  <SessionSendErrorBanner sessionId={sessionId} isConnected={streamConnected} isReconnecting={streamReconnecting} />
                  <SessionGoalBar sessionID={sessionId} directory={resolvedDirectory} />
                  <BackgroundWorkBar
                    sessionID={sessionId}
                    directory={directory}
                    messages={messages}
                    isSessionActive={isSessionActive}
                    onChildSessionClick={handleChildSessionClick}
                  />
                </div>
                <SessionTranscriptContext.Provider value={transcriptSnapshot}>
                  <PromptInput
                    key={sessionId}
                    ref={promptInputRef}
                    directory={directory}
                    goalDirectory={resolvedDirectory}
                    sessionID={sessionId}
                    onVoiceConversationActiveChange={setIsVoiceConversationActive}
                    onSuggestionsOpenChange={setHasComposerSuggestions}
                    isSessionActive={isSessionActive}
                    isStreamingResponse={isStreamingResponse}
                    onScrollToBottom={scrollToBottom}
                    commandActions={commandActions}
                    onPromptChange={setHasPromptContent}
                    trailingAction={composerTrailingAction}
                  />
                </SessionTranscriptContext.Provider>
              </div>
            </div>
          </div>
        )}
      </div>

      {sideQuestion && (
        <SideQuestionDialog
          key={sideQuestion.id}
          open
          sessionID={sessionId}
          initialQuestion={sideQuestion.question}
          onOpenChange={(open) => {
            if (!open) setSideQuestion(null)
          }}
        />
      )}

      {messagePickerMode && (
        <SessionMessagePickerDialog
          open
          onOpenChange={(open) => {
            if (!open) setMessagePickerMode(null);
          }}
          title={messagePickerMode === 'fork' ? 'Fork session' : 'Jump to message'}
          leadingOptionLabel={messagePickerMode === 'fork' ? 'Entire conversation' : undefined}
          messages={messagePickerMode === 'fork' ? forkPickerMessages ?? [] : messages}
          loading={messagePickerMode === 'fork' && forkPickerLoading}
          onSelect={messagePickerMode === 'fork' ? handleForkAtMessage : handleJumpToMessage}
        />
      )}
    </div>
  );

  if (shortcutScope === 'pane') {
    return <ShortcutScopeContext.Provider value={rootRef}>{chatPane}</ShortcutScopeContext.Provider>;
  }

  return chatPane;
}
