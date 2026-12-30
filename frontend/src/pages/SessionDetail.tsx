import { useState } from "react";
import { useParams, useNavigate, Navigate, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { repoQueryOptions } from "@/lib/repoQuery";
import { MessageThread } from "@/components/message/MessageThread";
import { PromptInput, type PromptInputHandle } from "@/components/message/PromptInput";
import { X, CornerUpLeft, GitBranch, ArrowDown, Server, Images } from "lucide-react";
import { Header } from "@/components/ui/header";
import { Badge } from "@/components/ui/badge";
import { getServerProjectPath, getSessionListPath, getSessionPath } from '@/lib/navigation'
import { FetchError } from '@/api/fetchWrapper'

import { FileBrowserSheet } from "@/components/file-browser/FileBrowserSheet";
import { NotFoundState } from "@/components/ui/not-found-state";
import { useSession, useInterruptSession, useUpdateSession, useCreateSession } from "@/hooks/useOpenCode";
import { useSessionLifecycleActions } from "@/hooks/useSessionLifecycleActions";
import { useSessionTranscript } from "@/hooks/useSessionTranscript";
import { useAutoOpenWalkthrough } from "@/hooks/useAutoOpenWalkthrough";
import { useRepoActivity } from "@/hooks/useRepoActivity";
import { useRepoSiblings } from "@/hooks/useRepoSiblings";
import { useSSE } from "@/hooks/useSSE";
import { useVcsInfo } from "@/hooks/useVcsInfo";
import { useUIState } from "@/stores/uiStateStore";
import { useComposerDraftStore } from "@/stores/composerDraftStore";
import { useSettings } from "@/hooks/useSettings";
import { useModelSelection } from "@/hooks/useModelSelection";
import { useShortcutActions } from "@/contexts/keyboard-shortcuts-context";
import { useSettingsDialog } from "@/hooks/useSettingsDialog";
import { SHOW_SCROLL_BUTTON_THRESHOLD_PX, useAutoScroll } from "@/hooks/useAutoScroll";
import { useMobile } from "@/hooks/useMobile";
import { useMobileDrawer } from "@/hooks/useMobileDrawer";
import { useToolPanelLayout } from "@/hooks/useToolPanelLayout";
import { useVisualViewport } from "@/hooks/useVisualViewport";
import { getAssistantText, useAutoPlayLastResponse } from "@/hooks/useAutoPlayLastResponse";
import { useEffect, useRef, useCallback, useMemo } from "react";
import { MessageSkeleton } from "@/components/message/MessageSkeleton";
import { exportSession, downloadMarkdown } from "@/lib/exportSession";
import { saveFile } from "@/lib/download";
import { copyTextToClipboard } from "@/lib/clipboard";
import { getMessagesContentVersion } from "./sessionContentVersion";
import { useSpeakVisibleMessages } from "@/hooks/useSpeakVisibleMessages";
import { useTranscriptVerbosityCycle } from "@/components/message/useTranscriptVerbosityCycle";
import { showToast } from "@/lib/toast";
import { getWorkspaceFilePath } from "@/lib/markdownLinks";
import { getRepoDisplayName, getDirectoryName, cn } from "@/lib/utils";
import { resolveSessionBranch } from "@/lib/activeWork";
import { RepoMcpDialog } from "@/components/repo/RepoMcpDialog";
import { ProjectActionsMenu } from "@/components/repo/ProjectActionsMenu";
import { RepoActionsDialog } from "@/components/repo/RepoActionsDialog";
import { ResetPermissionsDialog } from "@/components/repo/ResetPermissionsDialog";
import { RepoSkillsDialog } from "@/components/repo/RepoSkillsDialog";
import { compactSession, findRemoteProjectForDirectory, findRemoteProjectForSession, forkSession, listSessionMessages, remoteProjectName } from "@/api/opencode";
import { useOpenCodeServerId, isLocalOpenCodeServer } from "@/contexts/opencode-server-context";
import { useRemoteProjects } from "@/hooks/useRemoteProjects";
import { useSwipeNavigation } from "@/contexts/swipe-navigation-context";
import { useOpenCodeServers, useOpenCodeServerStatuses } from "@/hooks/useOpenCodeServers";
import { serverScopedKey } from "@/lib/serverScope";
import { useSessionStatus } from "@/stores/sessionStatusStore";
import { attentionKey, useSessionAttentionStore } from "@/stores/sessionAttentionStore";
import type { PageCommandActions } from "@/lib/builtinCommands";
import { useRedoMessage, useUndoMessage } from "@/hooks/useUndoMessage";
import { usePermissions, useForms } from "@/contexts/event-context";
import { SessionTranscriptContext, type SessionTranscriptSnapshot } from "@/contexts/session-transcript-context";
import type { FormInfo, SessionMessageInfo } from "@opencode-manager/shared/opencode";
import type { SkillFileInfo } from "@opencode-manager/shared";
import { formatOpenCodeModelRef } from "@opencode-manager/shared/opencode";
import { FormPrompt } from "@/components/session/FormPrompt";
import { ComposerRequestDock } from "@/components/session/ComposerRequestDock";
import { clearFormDraft } from "@/lib/formDrafts";
import { MinimizedFormIndicator } from "@/components/session/MinimizedFormIndicator";
import { PendingActionsGroup } from "@/components/notifications/PendingActionsGroup";
import { SourceControlPanel, RemoteSourceControlPanel } from "@/components/source-control";
import { TerminalPanel } from "@/components/terminal/TerminalPanel";
import { PreviewPanel } from "@/components/preview/PreviewPanel";
import { SessionSendErrorBanner } from "@/components/session/SessionSendErrorBanner";
import { ReconnectingBanner } from "@/components/session/ReconnectingBanner";
import { SessionDetailsSheet } from "@/components/session/SessionDetailsSheet";
import { SessionWorkspaceTools } from "@/components/session/details/SessionWorkspaceTools";
import { SessionMediaSheet } from "@/components/session/media/SessionMediaSheet";
import { SessionUsageSheet } from "@/components/usage/SessionUsageSheet";
import { applyRevertBoundary } from "@/lib/sessionRevert";
import { MultiRunSheet } from "@/components/repo/MultiRunSheet";
import { RemoteMultiRun } from "@/components/repo/RemoteMultiRunButton";
import { RepoSecretsDialog } from "@/components/secrets/RepoSecretsDialog";
import { ServerSchedulesDialog } from "@/components/schedules/ServerSchedulesDialog";
import { BackgroundWorkBar } from "@/components/session/BackgroundWorkBar";
import { ComposerPillRows } from "@/components/session/ComposerPillRows";
import { TextToSpeechMiniBar } from "@/components/message/TextToSpeechMiniBar";
import { SpeechToggleButton } from "@/components/message/SpeechToggleButton";
import { hasModalSurface, useSessionSpeechScope, useSpeechSurface, useSpeechSurfaceStore } from "@/stores/speechSurfaceStore";
import { SessionGoalBar } from "@/components/session/SessionGoalBar";
import { useDialogParam } from "@/hooks/useDialogParam";
import { useTerminalDialogParam } from "@/hooks/useOpenTerminal";
import { DrawerTriggerButton } from "@/components/navigation/DrawerTriggerButton";
import { MobileSessionHeader } from "@/components/session/MobileSessionHeader";
import { SessionMoreMenu } from "@/components/session/SessionMoreMenu";
import type { SessionActions } from "@/components/session/sessionActions";
import { SideQuestionDialog } from "@/components/session/SideQuestionDialog";
import { SessionMessagePickerDialog } from "@/components/session/SessionMessagePickerDialog";
import { ChangesWalkthroughSheet, type WalkthroughSourceRequest } from "@/components/session/ChangesWalkthroughSheet";
import { ToolSidePanel } from "@/components/navigation/ToolSidePanel";
import type { MultiRunTarget, WalkthroughSource } from "@opencode-manager/shared/schemas";
import { useToolPanel } from "@/hooks/useToolPanel";

const OLDER_HISTORY_SCROLL_THRESHOLD_PX = 200

const PENDING_ACTION_SYNC_INTERVAL_MS = 30000
const PROMPT_OVERLAY_CLEARANCE_PX = 16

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

function isSessionNotFoundError(cause: unknown): boolean {
  return cause instanceof FetchError && (cause.statusCode === 400 || cause.statusCode === 404)
}

export function SessionDetail() {
  const serverId = useOpenCodeServerId();
  const isRemoteServer = !isLocalOpenCodeServer(serverId);
  const { id, sessionId } = useParams<{ id: string; sessionId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const swipeNav = useSwipeNavigation();
  const repoId = Number(id) || 0;
  const isAssistantSession = new URLSearchParams(location.search).get('assistant') === '1';
  const multiRunTarget = useMemo<MultiRunTarget | undefined>(
    () => (isRemoteServer || isAssistantSession || repoId <= 0 ? undefined : { kind: 'repo', repoId }),
    [isRemoteServer, isAssistantSession, repoId],
  );
  const { preferences, updateSettings } = useSettings();
  const cycleTranscriptVerbosity = useTranscriptVerbosityCycle();
  const { open: openSettings, openTab: openSettingsTab } = useSettingsDialog();
  const messageContainerRef = useRef<HTMLDivElement>(null);
  const [messageContainer, setMessageContainer] = useState<HTMLDivElement | null>(null);
  const promptInputRef = useRef<PromptInputHandle>(null);
  const [sessionDetailsOpen, setSessionDetailsOpen] = useState(false);
  const [fileBrowserOpen, setFileBrowserOpen] = useDialogParam('files');
  const [mcpDialogOpen, setMcpDialogOpen] = useDialogParam('mcp');
  const [skillsDialogOpen, setSkillsDialogOpen] = useDialogParam('skills');
  const [sourceControlOpen, setSourceControlOpen] = useDialogParam('sourceControl');
  const [terminalOpen, setTerminalOpen] = useTerminalDialogParam();
  const [actionsDialogOpen, setActionsDialogOpen] = useDialogParam('actions');
  const [previewOpen, setPreviewOpen] = useDialogParam('preview');
  const [resetPermissionsOpen, setResetPermissionsOpen] = useDialogParam('resetPermissions');
  const [walkthroughOpen, setWalkthroughOpen] = useDialogParam('walkthrough');
  const [mediaOpen, setMediaOpen] = useDialogParam('media');
  const [usageOpen, setUsageOpen] = useDialogParam('usage');
  const [multiRunsOpen, setMultiRunsOpen] = useDialogParam('multiRuns');
  const [secretsOpen, setSecretsOpen] = useDialogParam('secrets');
  const [serverSchedulesOpen, setServerSchedulesOpen] = useDialogParam('serverSchedules');
  const [requestedWalkthroughSource, setRequestedWalkthroughSource] = useState<WalkthroughSourceRequest | null>(null);
  const [selectedFilePath, setSelectedFilePath] = useState<string | undefined>();
  const [showScrollButton, setShowScrollButton] = useState(false);
  const [hasPromptContent, setHasPromptContent] = useState(false);
  const [hasComposerSuggestions, setHasComposerSuggestions] = useState(false);
  const [isVoiceConversationActive, setIsVoiceConversationActive] = useState(false);
  const [minimizedFormId, setMinimizedFormId] = useState<string | null>(null);
  const [sideQuestion, setSideQuestion] = useState<{ id: number; question: string } | null>(null);
  const [messagePickerMode, setMessagePickerMode] = useState<'fork' | 'timeline' | null>(null);
  const [forkPickerMessages, setForkPickerMessages] = useState<SessionMessageInfo[] | null>(null);
  const [forkPickerLoading, setForkPickerLoading] = useState(false);

  const isMobile = useMobile();
  useSessionSpeechScope(true);
  const { openDrawer } = useMobileDrawer();
  const { docked, showRail } = useToolPanelLayout();
  const sidePanel = useToolPanel(showRail);
  const { activeTool: activePanelTool, toggleTool: togglePanelTool } = sidePanel;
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
    enabled: id !== undefined && !isRemoteServer,
  });

  useRepoActivity(repoId, Boolean(repo) && !isRemoteServer);

  const repoDirectory = repo?.fullPath;
  const [resolvedSessionDirectory, setResolvedSessionDirectory] = useState<{ sessionId: string; directory: string } | null>(null);
  const resolvedDirectory = (
    resolvedSessionDirectory && resolvedSessionDirectory.sessionId === sessionId
      ? resolvedSessionDirectory.directory
      : undefined
  );
  const sessionDirectory = isRemoteServer ? resolvedDirectory : resolvedDirectory ?? repoDirectory;

  const { data: repoSiblings } = useRepoSiblings(!isAssistantSession && !isRemoteServer && repo && !repo.isWorktree ? repoId : undefined);

  const { servers: linkedServers } = useOpenCodeServers({ enabled: isRemoteServer });

  const { projects: remoteProjects } = useRemoteProjects(serverId, { enabled: isRemoteServer });

  const { data: session, isLoading: sessionLoading, error: sessionQueryError } = useSession(
    sessionId,
    sessionDirectory,
  );

  const remoteProject = useMemo(() => {
    if (!isRemoteServer) return undefined;
    if (session) return findRemoteProjectForSession(remoteProjects, session);
    if (!sessionDirectory) return undefined;
    return findRemoteProjectForDirectory(remoteProjects, sessionDirectory);
  }, [isRemoteServer, remoteProjects, session, sessionDirectory]);

  const remoteProjectDirectory = remoteProject?.canonical ?? sessionDirectory;
  const remoteProjectBackPath = isRemoteServer && remoteProjectDirectory
    ? getServerProjectPath(serverId, remoteProjectDirectory)
    : '/';

  const remoteProjectDisplayName = remoteProject ? remoteProjectName(remoteProject) : undefined;

  const sessionBranch = useMemo(
    () => (repo && !isAssistantSession ? resolveSessionBranch(repo, sessionDirectory, repoSiblings) : null),
    [repo, isAssistantSession, sessionDirectory, repoSiblings],
  );

  const { data: remoteVcsInfo } = useVcsInfo(sessionDirectory, serverId, { enabled: isRemoteServer });
  const headerBranch = isRemoteServer ? remoteVcsInfo?.branch.current ?? null : sessionBranch;

  const sessionLifecycle = useSessionLifecycleActions(session, serverId);

  const parentSessionPath = session?.parentID
    ? getSessionPath(repoId, session.parentID, { serverId })
    : null;

  useEffect(() => {
    swipeNav?.setBackTarget(parentSessionPath);
    return () => {
      swipeNav?.setBackTarget(null);
    };
  }, [parentSessionPath, swipeNav]);

  useEffect(() => {
    const directory = session?.location.directory;
    if (!sessionId || !directory) return;
    setResolvedSessionDirectory((current) => (
      current?.sessionId === sessionId && current.directory === directory
        ? current
        : { sessionId, directory }
    ));
  }, [sessionId, session?.location.directory]);

  const { isConnected, isReconnecting } = useSSE(sessionDirectory, sessionId);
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
  } = useSessionTranscript(sessionId ?? '', sessionDirectory ?? '');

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
  const liveSessionActivityAt = useSessionAttentionStore((state) => (
    state.live.serverId === serverId && sessionId ? state.live.sessions[sessionId]?.activityAt : undefined
  ));
  const sessionActivityAt = Math.max(session?.time.idle ?? 0, session?.time.updated ?? 0, liveSessionActivityAt ?? 0);
  const openedAttentionKeyRef = useRef<string | null>(null);

  const syncSessionViewed = useCallback(() => {
    if (!sessionId || (!session && liveSessionActivityAt === undefined)) return;
    if (document.visibilityState !== 'visible') return;
    const key = attentionKey(serverId, sessionId);
    const isInitialView = openedAttentionKeyRef.current !== key;
    openedAttentionKeyRef.current = key;
    const store = useSessionAttentionStore.getState();
    if (!isInitialView && store.records[key]?.manualUnread === true) return;
    store.markViewed(serverId, sessionId, Math.max(Date.now(), sessionActivityAt));
  }, [liveSessionActivityAt, serverId, session, sessionActivityAt, sessionId]);

  useEffect(() => {
    syncSessionViewed();
  }, [syncSessionViewed, messagesContentVersion, transcriptStatus]);

  useEffect(() => {
    const handleAttentionSync = () => syncSessionViewed();
    document.addEventListener('visibilitychange', handleAttentionSync);
    window.addEventListener('focus', handleAttentionSync);
    return () => {
      document.removeEventListener('visibilitychange', handleAttentionSync);
      window.removeEventListener('focus', handleAttentionSync);
    };
  }, [syncSessionViewed]);

  const isTranscriptLoading = repoLoading || sessionLoading || messagesLoading;

  const attachMessageContainer = useCallback((element: HTMLDivElement | null) => {
    messageContainerRef.current = element;
    setMessageContainer(element);
  }, []);

  const { scrollToBottom, scrollByUser, disengage } = useAutoScroll({
    container: messageContainer,
    messages,
    sessionId,
    contentVersion: messagesContentVersion,
    layoutVersion: `${pendingPrompts.length}:${promptOverlayHeight}:${inputBottomOffset}`,
    isContentReady: !isTranscriptLoading && Boolean(sessionDirectory),
    onScrollStateChange: setShowScrollButton
  });

  const handleMessageScroll = useCallback((event: React.UIEvent<HTMLDivElement>) => {
    if (!hasOlder || !fetchOlder) return
    if (event.currentTarget.scrollTop > OLDER_HISTORY_SCROLL_THRESHOLD_PX) return
    void fetchOlder().catch(() => undefined)
  }, [fetchOlder, hasOlder]);
  const interruptSession = useInterruptSession();
  const { mutateAsync: updateSessionAsync } = useUpdateSession(sessionDirectory);
  const { mutateAsync: createSessionAsync } = useCreateSession(sessionDirectory);
  const modelSelectionSession = useMemo(
    () => (sessionId ? { id: sessionId, agent: session?.agent, model: session?.model } : undefined),
    [sessionId, session?.agent, session?.model],
  );
  const { modelRef } = useModelSelection(sessionDirectory, modelSelectionSession);
  const beginCompaction = useSessionStatus((state) => state.beginCompaction);
  const endCompaction = useSessionStatus((state) => state.endCompaction);
  const isEditingMessage = useUIState((state) => state.isEditingMessage);
  const hasModalOverlay = useSpeechSurfaceStore((state) => hasModalSurface(state.surfaces));
  useSpeechSurface({
    id: 'session-main',
    getElement: () => messageContainerRef.current,
    getScrollContainer: () => messageContainerRef.current,
    mode: 'session-messages',
    priority: 20,
    modal: false,
    bottomInset: promptOverlayHeight + inputBottomOffset,
    enabled: Boolean(sessionDirectory),
  });
  const { syncForSession: syncPermissionsForSession } = usePermissions();
  const { getForSession: getFormForSession, reply: replyToForm, cancel: cancelForm, syncForSession: syncFormsForSession, forgetPendingActionsForSession } = useForms();
  const currentForm = sessionId ? getFormForSession(sessionId) : null;
  const minimizedForm = currentForm && currentForm.id === minimizedFormId ? currentForm : null;
  const isFormOpen = !!currentForm && !minimizedForm;

  useEffect(() => {
    if (!sessionId) return;
    if (!isSessionNotFoundError(sessionQueryError)) return;
    forgetPendingActionsForSession(sessionId);
  }, [sessionId, sessionQueryError, forgetPendingActionsForSession]);

  const lastAssistantMessage = messages.filter(m => m.type === 'assistant').at(-1);
  const lastAssistantText = getAssistantText(lastAssistantMessage);
  
  const isSessionActive = useMemo(() => {
    if (transcriptStatus !== 'idle') return true
    if (lastAssistantMessage && lastAssistantMessage.time.completed === undefined) return true
    return false
  }, [lastAssistantMessage, transcriptStatus])
  const hasIncompleteMessages = lastAssistantMessage ? lastAssistantMessage.time.completed === undefined : false;
  const isStreamingResponse = hasIncompleteMessages && isSessionActive;
  const workspaceBasePath = repo?.localPath;

  useAutoPlayLastResponse({
    sessionId: sessionId ?? '',
    lastAssistantMessage,
    lastAssistantText,
    enabled: !isVoiceConversationActive,
  });

  const handleShowSessionsDialog = useCallback(() => {
    if (isMobile) {
      openDrawer();
      return;
    }
    if (activePanelTool !== 'sessions') togglePanelTool('sessions');
  }, [isMobile, openDrawer, activePanelTool, togglePanelTool]);
  const handleShowMcpDialog = useCallback(() => setMcpDialogOpen(true), [setMcpDialogOpen]);
  const handleShowSkillsDialog = useCallback(() => setSkillsDialogOpen(true), [setSkillsDialogOpen]);
  const handleShowWalkthrough = useCallback((source?: WalkthroughSource) => {
    setRequestedWalkthroughSource({
      sessionId: sessionId ?? '',
      source,
    });
    setWalkthroughOpen(true);
  }, [sessionId, setWalkthroughOpen]);
  const handleShowWalkthroughCommand = useCallback(() => handleShowWalkthrough(), [handleShowWalkthrough]);
  const walkthroughSourceRequest =
    requestedWalkthroughSource && requestedWalkthroughSource.sessionId === (sessionId ?? '')
      ? requestedWalkthroughSource
      : undefined;
  const handleSkillLoaded = useCallback((skill: SkillFileInfo) => showToast.success(`Loaded skill: ${skill.name}`), []);
  const handleConnectProvider = useCallback(() => openSettingsTab('providers'), [openSettingsTab]);

  useAutoOpenWalkthrough({
    sessionId,
    messages,
    enabled: docked && !isRemoteServer,
    loading: messagesLoading,
    onOpen: handleShowWalkthrough,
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
    if (!sessionDirectory || !sessionId) return
    await Promise.all([
      syncPermissionsForSession(sessionDirectory, sessionId, serverId),
      syncFormsForSession(sessionDirectory, sessionId, serverId),
    ])
  }, [sessionDirectory, sessionId, serverId, syncPermissionsForSession, syncFormsForSession])

  useQuery({
    queryKey: serverScopedKey(['opencode', 'pending-actions', sessionId, sessionDirectory], serverId),
    queryFn: async () => {
      await syncPendingActionsForSession()
      return null
    },
    enabled: !!sessionDirectory && !!sessionId,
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
        navigate(getSessionPath(repoId, newSession.id, { serverId }));
      }
    } catch {
      showToast.error('Failed to create new session');
    }
  }, [createSessionAsync, navigate, repoId, serverId]);

  const { mutateAsync: undoMessageAsync } = useUndoMessage({
    sessionId: sessionId ?? '',
    directory: sessionDirectory,
    onSuccess: (restoredPrompt) => promptInputRef.current?.setPromptValue(restoredPrompt),
  });
  const { mutateAsync: redoMessageAsync } = useRedoMessage({
    sessionId: sessionId ?? '',
    directory: sessionDirectory,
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
        if (messageID) {
          const chosenMessage = forkPickerMessages?.find((message) => message.id === messageID);
          if (chosenMessage?.type === 'user') {
            const draftStore = useComposerDraftStore.getState();
            draftStore.saveDraft(forkedSession.id, {
              ...draftStore.getDraft(forkedSession.id),
              prompt: chosenMessage.text,
            });
          }
        }
        navigate(getSessionPath(repoId, forkedSession.id, { serverId }));
        showToast.success('Session forked');
      }
    } catch (error) {
      showToast.error(`Fork failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }, [sessionId, forkPickerMessages, navigate, repoId, serverId]);

  const openTimelinePicker = useCallback(() => setMessagePickerMode('timeline'), []);

  const handleJumpToMessage = useCallback((messageID?: string) => {
    setMessagePickerMode(null);
    if (!messageID) return;
    const container = messageContainerRef.current;
    if (!container) return;
    const target = Array.from(
      container.querySelectorAll<HTMLElement>('[data-message-id]'),
    ).find((element) => element.dataset.messageId === messageID);
    if (target) {
      const targetScrollTop = container.scrollTop
        + (target.getBoundingClientRect().top - container.getBoundingClientRect().top);
      const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
      const projectedScrollTop = Math.max(0, Math.min(targetScrollTop, maxScrollTop));
      if (maxScrollTop - projectedScrollTop > SHOW_SCROLL_BUTTON_THRESHOLD_PX) {
        disengage();
      }
    }
    target?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [disengage]);

  const handleCloseSession = useCallback(() => {
    if (isRemoteServer) {
      navigate(remoteProjectBackPath)
      return
    }
    const tab = new URLSearchParams(location.search).get('repoTab') ?? undefined;
    navigate(getSessionListPath(repoId, isAssistantSession, tab))
  }, [navigate, repoId, isAssistantSession, isRemoteServer, remoteProjectBackPath, location.search])

  const handleOpenModelDialog = useCallback(() => {
    promptInputRef.current?.openModelPicker();
  }, [])

  const handleInterruptSession = () => {
    if (sessionId) {
      interruptSession.mutate(sessionId);
    }
  };

  const handleFileClick = useCallback((filePath: string) => {
    setSelectedFilePath(getWorkspaceFilePath(filePath, {
      directory: sessionDirectory,
      repoFullPath: repo?.fullPath,
      repoLocalPath: repo?.localPath,
    }))
    setFileBrowserOpen(true)
  }, [repo?.fullPath, repo?.localPath, sessionDirectory, setFileBrowserOpen]);

  const renameSession = useCallback(async (title: string) => {
    if (!sessionId) throw new Error('No active session');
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

  const handleFileBrowserClose = useCallback(() => setFileBrowserOpen(false), [setFileBrowserOpen]);

  const filesVisible = fileBrowserOpen || sidePanel.activeTool === 'files';
  useEffect(() => {
    if (!filesVisible) setSelectedFilePath(undefined);
  }, [filesVisible]);

  const handleChildSessionClick = useCallback((childSessionId: string) => {
    navigate(getSessionPath(repoId, childSessionId, { serverId }))
  }, [navigate, repoId, serverId]);

  const handleParentSessionClick = useCallback(() => {
    if (session?.parentID) {
      navigate(getSessionPath(repoId, session.parentID, { serverId }))
    }
  }, [navigate, repoId, session?.parentID, serverId]);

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

  const handleExportSessionJson = useCallback(async () => {
    if (!session || !sessionId) {
      showToast.error('No session data to export')
      return
    }
    try {
      const history = await fetchCompleteSessionHistory(sessionId, serverId)
      const filename = `${session.id}.json`
      const saved = await saveFile(
        new Blob([JSON.stringify(history, null, 2)], { type: 'application/json' }),
        filename,
      )
      if (saved) showToast.success(`Exported to ${filename}`)
    } catch {
      showToast.error('Failed to export session')
    }
  }, [session, sessionId, serverId]);

  const handleShareSession = useCallback(async () => {
    const result = await buildSessionExport().catch(() => null)
    if (!result) {
      showToast.error('Failed to export session')
      return
    }
    const file = new File([result.content], result.filename, { type: 'text/markdown' })
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file] })
      } catch (error) {
        if (!(error instanceof DOMException && error.name === 'AbortError')) {
          showToast.error('Failed to share session')
        }
      }
      return
    }
    if (await downloadMarkdown(result.content, result.filename)) {
      showToast.success(`Exported to ${result.filename}`)
    }
  }, [buildSessionExport]);

  const sessionActions = useMemo<SessionActions>(() => ({
    rename: () => setSessionDetailsOpen(true),
    autoRename: () => handleRenameSession(''),
    compact: () => {
      void handleCompact()
    },
    fork: openForkPicker,
    exportMarkdown: () => {
      void handleExportSession()
    },
    exportJson: handleExportSessionJson,
    share: handleShareSession,
    openMedia: () => setMediaOpen(true),
    openInfo: () => setSessionDetailsOpen(true),
    lifecycle: sessionLifecycle,
  }), [
    sessionLifecycle,
    handleRenameSession,
    handleCompact,
    openForkPicker,
    handleExportSession,
    handleExportSessionJson,
    handleShareSession,
    setMediaOpen,
  ]);

  const handleAskSideQuestion = useCallback((question: string) => {
    setSideQuestion({ id: Date.now(), question });
  }, []);

  const commandActions = useMemo<PageCommandActions>(() => ({
    showSessions: handleShowSessionsDialog,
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
    showMcp: handleShowMcpDialog,
    showSkills: handleShowSkillsDialog,
    showWalkthrough: handleShowWalkthroughCommand,
    showSettings: openSettings,
    connectProvider: handleConnectProvider,
  }), [
    handleShowSessionsDialog,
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
    handleShowMcpDialog,
    handleShowSkillsDialog,
    handleShowWalkthroughCommand,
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
    promptOverlayHeight + inputBottomOffset,
  );

  useShortcutActions({
    selectModel: handleOpenModelDialog,
    sessions: handleShowSessionsDialog,
    newSession: handleNewSession,
    closeSession: handleCloseSession,
    compact: handleCompact,
    undo: handleUndo,
    redo: handleRedo,
    fork: openForkPicker,
    timeline: openTimelinePicker,
    exportSession: handleExportSession,
    toggleMode: () => promptInputRef.current?.cycleAgent(),
    variantCycle: () => promptInputRef.current?.cycleVariant(),
    favoriteCycle: () => promptInputRef.current?.cycleFavoriteModel(),
    verbosityCycle: cycleTranscriptVerbosity,
    submit: () => document.querySelector<HTMLButtonElement>("[data-submit-prompt]")?.click(),
    abort: isSessionActive ? handleInterruptSession : undefined,
    clearPrompt: handleClearPrompt,
    halfPageUp: () => scrollMessagesByHalfPage(-1),
    halfPageDown: () => scrollMessagesByHalfPage(1),
    speakVisible: handleSpeakVisibleMessages,
  });

  const handleUndoMessage = useCallback((restoredPrompt: string) => {
    promptInputRef.current?.setPromptValue(restoredPrompt)
  }, []);

  if (!sessionId) {
    return <Navigate to="/" replace />;
  }

  if (!isAssistantSession && !isRemoteServer && repoLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-gradient-to-br from-background via-background to-background">
        <div className="flex flex-col items-center gap-2">
          <div className="w-8 h-8 animate-spin rounded-full border-2 border-muted border-t-foreground" />
          <span className="text-muted-foreground">Loading repository...</span>
        </div>
      </div>
    );
  }

  if (!isAssistantSession && !isRemoteServer && !repo) {
    return <NotFoundState message="Repository not found" backTo="/" backLabel="Back to repositories" />;
  }

  if (isSessionNotFoundError(sessionQueryError)) {
    const listTab = new URLSearchParams(location.search).get('repoTab') ?? undefined;
    return (
      <NotFoundState
        message="Session not found"
        backTo={isRemoteServer ? remoteProjectBackPath : getSessionListPath(repoId, isAssistantSession, listTab)}
        backLabel={isRemoteServer ? 'Back to projects' : 'Back to sessions'}
      />
    );
  }

  if (isRemoteServer) {
    if (sessionQueryError) {
      return (
        <NotFoundState
          message="Failed to load session"
          backTo={remoteProjectBackPath}
          backLabel="Back to projects"
        />
      );
    }

    if (sessionLoading || !sessionDirectory) {
      return (
        <div className="flex items-center justify-center min-h-screen bg-gradient-to-br from-background via-background to-background">
          <div className="flex flex-col items-center gap-2">
            <div className="w-8 h-8 animate-spin rounded-full border-2 border-muted border-t-foreground" />
            <span className="text-muted-foreground">Loading session...</span>
          </div>
        </div>
      );
    }
  }

  const linkedServer = linkedServers.find((candidate) => candidate.id === serverId);
  const projectDisplayName = isRemoteServer
    ? remoteProjectDisplayName ?? (sessionDirectory ? getDirectoryName(sessionDirectory) : 'Project')
    : isAssistantSession || !repo
      ? 'Assistant'
      : getRepoDisplayName(repo);
  const tabFromUrl = new URLSearchParams(location.search).get('repoTab') ?? undefined;
  const sessionBackPath = isRemoteServer
    ? remoteProjectBackPath
    : getSessionListPath(repoId, isAssistantSession, tabFromUrl);

  return (
    <div
      className="h-full max-h-full overflow-hidden bg-gradient-to-br from-background via-background to-background flex flex-col"
    >
      {!isMobile && (
      <div
        data-testid="session-header-region"
        className="flex-shrink-0 overflow-hidden bg-background max-h-72 sm:max-h-80"
      >
        <Header className="bg-background [&_button]:bg-background [&_button]:text-foreground [&_button]:border-border [&_button:hover]:bg-accent">
          <div className="flex items-center gap-1.5 sm:gap-3 min-w-0 flex-1">
            <Header.BackButton to={sessionBackPath} className="text-xs sm:text-sm" />
            <div className="min-w-0 flex-1">
              <h1 className="min-w-0 max-w-full text-xs sm:text-base font-semibold">
                <button
                  type="button"
                  onClick={() => setSessionDetailsOpen(true)}
                  aria-label={`Session details: ${session?.title || "Untitled Session"}`}
                  className="block min-w-0 max-w-full cursor-pointer text-left"
                >
                  <span className="block truncate bg-gradient-to-r from-foreground to-muted-foreground bg-clip-text text-transparent transition-opacity hover:opacity-80">
                    {session?.title || "Untitled Session"}
                  </span>
                </button>
              </h1>
              {session?.parentID ? (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    handleParentSessionClick();
                  }}
                  aria-label="Parent session"
                  className="mt-0.5 inline-flex max-w-full items-center gap-1 rounded-full border border-info/40 px-2 py-0.5 text-2xs sm:text-xs text-info transition-colors hover:bg-info/10"
                >
                  <CornerUpLeft className="h-3 w-3 shrink-0" />
                  <span className="truncate">Parent session</span>
                </button>
              ) : (
                <p className="flex min-w-0 items-center gap-1 text-2xs sm:text-xs text-muted-foreground">
                  {isRemoteServer && (
                    <Server aria-label="Remote server" className="h-3 w-3 shrink-0 text-highlight" />
                  )}
                  <span className="truncate text-highlight">{projectDisplayName}</span>
                  {headerBranch && (
                    <span className="truncate font-mono sm:hidden"> · {headerBranch}</span>
                  )}
                </p>
              )}
            </div>
            {headerBranch && (
              <Badge
                variant="outline"
                data-testid="session-branch"
                title={`Branch: ${headerBranch}`}
                className="hidden sm:inline-flex max-w-44 shrink-0 items-center gap-1 border-border bg-card px-2 font-mono text-2xs font-normal text-muted-foreground"
              >
                <GitBranch className="h-3 w-3 shrink-0" />
                <span className="truncate">{headerBranch}</span>
              </Badge>
            )}
          </div>
          <Header.Actions className="gap-2 sm:gap-4">
            <SpeechToggleButton
              surfaceId="session-main"
              getContainer={() => messageContainerRef.current}
              getScrollContainer={() => messageContainerRef.current}
              mode="session-messages"
              bottomInset={promptOverlayHeight + inputBottomOffset}
              className="h-8 w-8"
            />
            <div className="flex items-center gap-1">
              {!isAssistantSession && !isRemoteServer && (
                <ProjectActionsMenu repoId={repoId} directory={sessionDirectory} />
              )}
              <PendingActionsGroup showScheduleReports={!isRemoteServer} />
            </div>
            <DrawerTriggerButton className="md:hidden" />
          </Header.Actions>
        </Header>
        <ReconnectingBanner key={sessionId} connected={streamConnected} />
      </div>
      )}

      <div className="flex flex-1 min-h-0">
      <div className="relative flex-1 min-w-0 overflow-hidden flex flex-col">
        {isMobile && sessionId && (
          <div data-testid="session-header-region" className="absolute inset-x-0 top-0 z-30">
            <div aria-hidden="true" data-testid="session-header-safe-cap" className="h-[var(--safe-area-top)] bg-background" />
            <MobileSessionHeader
              sessionId={sessionId}
              title={session?.title}
              projectName={projectDisplayName}
              isBusy={isSessionActive}
              parentID={session?.parentID}
              repoId={repoId}
              serverId={serverId}
              onOpenDetails={() => setSessionDetailsOpen(true)}
              onBackToParent={handleParentSessionClick}
              trailingAction={
                <div className="flex items-center">
                  <SpeechToggleButton
                    surfaceId="session-main"
                    getContainer={() => messageContainerRef.current}
                    getScrollContainer={() => messageContainerRef.current}
                    mode="session-messages"
                    bottomInset={promptOverlayHeight + inputBottomOffset}
                    className="h-11 w-11 rounded-full"
                    iconClassName="h-5 w-5"
                  />
                  <SessionMoreMenu
                    actions={sessionActions}
                    sessionID={sessionId}
                    directory={sessionDirectory}
                    revertMessageID={revertMessageID}
                    isChild={Boolean(session?.parentID)}
                    onDeleted={() => navigate('/')}
                  />
                </div>
              }
            />
          </div>
        )}
        <div key={sessionId} data-testid="session-message-scroll" ref={attachMessageContainer} onScroll={handleMessageScroll} className={cn(
          "flex-1 overflow-y-auto overflow-x-hidden overscroll-contain",
          isMobile
            ? "[mask-image:linear-gradient(to_bottom,transparent_var(--safe-area-top),black_calc(var(--safe-area-top)_+_16px),black)] pt-[calc(var(--safe-area-top)_+_3.25rem)]"
            : "[mask-image:linear-gradient(to_bottom,transparent,black_16px,black)]",
        )} style={{ paddingBottom: promptOverlayHeight + inputBottomOffset + PROMPT_OVERLAY_CLEARANCE_PX }}>
          {isTranscriptLoading ? (
            <MessageSkeleton />
          ) : sessionDirectory ? (
            <MessageThread 
              sessionID={sessionId} 
              directory={sessionDirectory}
              repoFullPath={repo?.fullPath}
              repoLocalPath={repo?.localPath}
              messages={messages}
              pending={pendingPrompts}
              isSessionBusy={isSessionActive}
              onFileClick={isRemoteServer && !sessionDirectory ? undefined : handleFileClick}
              onChildSessionClick={handleChildSessionClick}
              onOpenWalkthrough={isRemoteServer ? undefined : handleShowWalkthrough}
              onUndoMessage={handleUndoMessage}
              model={modelRef ? formatOpenCodeModelRef(modelRef) : undefined}
            />
          ) : null}
        </div>
        {sessionDirectory && !isEditingMessage && (
          <div
            data-testid="prompt-overlay"
            className={cn(
              "@container/composer absolute left-0 right-0 flex justify-center",
              isFormOpen && !isMobile ? "top-0 flex-col items-center justify-end pointer-events-none md:pt-3" : "border-t border-border/50 bg-background",
            )}
            style={{ bottom: inputBottomOffset }}
          >
            <div
              ref={promptOverlayRef}
              className={cn(
                "relative",
                isFormOpen && "pointer-events-auto",
                cn("w-full md:w-[94%] md:max-w-4xl", isFormOpen && !isMobile && "flex max-h-full min-h-0 flex-col"),
              )}
            >
              {isMobile && (
                <div className="pointer-events-none absolute bottom-full left-[3%] right-[3%] z-40 mb-2 pr-12">
                  <ComposerPillRows
                    sessionID={sessionId}
                    directory={sessionDirectory}
                    messages={messages}
                    isSessionActive={isSessionActive}
                    pending={pendingPrompts}
                    connected={streamConnected}
                    onChildSessionClick={handleChildSessionClick}
                    multiRunTarget={multiRunTarget}
                  />
                </div>
              )}
              <div className="absolute bottom-full right-[3%] md:right-0 mb-2 z-50 flex flex-col items-end gap-2">
                {showScrollButton && isMobile && (
                  <button
                    type="button"
                    aria-label="Back to latest"
                    title="Back to latest"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={scrollToBottom}
                    className="flex size-8 items-center justify-center rounded-full border border-border bg-card/90 text-foreground shadow-sm backdrop-blur-sm transition-colors hover:bg-accent active:scale-95"
                  >
                    <ArrowDown className="size-4" aria-hidden="true" />
                  </button>
                )}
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
              {showScrollButton && !isMobile && (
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
                  variant={isMobile ? 'slim' : 'bar'}
                  onRestore={handleRestoreForm}
                  onDismiss={handleDismissMinimizedForm}
                />
              )}
              {currentForm && !isMobile && !minimizedForm && (
                <FormPrompt
                  key={currentForm.id}
                  form={currentForm}
                  onReply={replyToForm}
                  onCancel={cancelForm}
                  onMinimize={() => handleMinimizeForm(currentForm)}
                  onAskSideQuestion={() => handleAskSideQuestion('')}
                />
              )}
              {currentForm && isMobile && (
                <div hidden={Boolean(minimizedForm)}>
                  <ComposerRequestDock
                    key={currentForm.id}
                    form={currentForm}
                    onReply={replyToForm}
                    onCancel={cancelForm}
                    onMinimize={() => handleMinimizeForm(currentForm)}
                    onAskSideQuestion={() => handleAskSideQuestion('')}
                    suspended={Boolean(minimizedForm)}
                  />
                </div>
              )}
              {!hasModalOverlay && <TextToSpeechMiniBar />}
              <div className={cn(isFormOpen && "bg-background")}>
                <div className="px-[3%] md:px-0">
                  <SessionSendErrorBanner sessionId={sessionId} isConnected={streamConnected} isReconnecting={streamReconnecting} />
                  <SessionGoalBar sessionID={sessionId} directory={resolvedDirectory} />
                  {!isMobile && (
                    <BackgroundWorkBar
                      sessionID={sessionId}
                      directory={sessionDirectory}
                      messages={messages}
                      isSessionActive={isSessionActive}
                      onChildSessionClick={handleChildSessionClick}
                    />
                  )}
                </div>
                <SessionTranscriptContext.Provider value={transcriptSnapshot}>
                  <PromptInput
                    key={sessionId}
                    ref={promptInputRef}
                    directory={sessionDirectory}
                    goalDirectory={resolvedDirectory}
                    sessionID={sessionId}
                    onVoiceConversationActiveChange={setIsVoiceConversationActive}
                    onSuggestionsOpenChange={setHasComposerSuggestions}
                    isSessionActive={isSessionActive}
                    isStreamingResponse={isStreamingResponse}
                    onScrollToBottom={scrollToBottom}
                    commandActions={commandActions}
                    onPromptChange={setHasPromptContent}
                  />
                </SessionTranscriptContext.Provider>
              </div>
            </div>
          </div>
        )}
      </div>
      {showRail && (
        <ToolSidePanel
          panel={sidePanel}
          repoId={isRemoteServer ? undefined : repoId}
          sessionId={sessionId}
          directory={sessionDirectory}
          filesBasePath={isRemoteServer ? sessionDirectory : workspaceBasePath}
          currentBranch={repo?.currentBranch || repo?.branch || "main"}
          selectedFilePath={selectedFilePath}
          repoDirectory={isRemoteServer ? sessionDirectory : repoDirectory}
          terminalTarget={isRemoteServer ? { kind: 'server', serverId } : { kind: 'repo', repoId }}
          onSkillLoaded={handleSkillLoaded}
          walkthroughSourceRequest={walkthroughSourceRequest}
          walkthroughModel={modelRef}
          walkthroughOnOpenSession={handleChildSessionClick}
          deleteActiveSessionPath={isRemoteServer ? remoteProjectBackPath : undefined}
        />
      )}
      </div>

      <SessionDetailsSheet
        open={sessionDetailsOpen}
        onOpenChange={setSessionDetailsOpen}
        title={session?.title}
        serverName={linkedServer?.name}
        remote={isRemoteServer}
        project={projectDisplayName}
        branch={headerBranch}
        directory={sessionDirectory}
        onRename={renameSession}
        sessionId={sessionId}
        actions={sessionActions}
        isChild={Boolean(session?.parentID)}
        mediaSlot={
          <button
            type="button"
            onClick={() => {
              setSessionDetailsOpen(false);
              setMediaOpen(true);
            }}
            className="flex min-h-11 items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-left text-sm text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Images aria-hidden="true" className="size-4" />
            <span className="flex flex-col">
              <span>Media</span>
              <span className="text-xs text-muted-foreground">Files and Links</span>
            </span>
          </button>
        }
        toolsSlot={<SessionWorkspaceTools onClose={() => setSessionDetailsOpen(false)} />}
        onOpenModelPicker={handleOpenModelDialog}
        onOpenUsage={() => setUsageOpen(true)}
        onDeleted={() => navigate('/')}
      />

      {isMobile && sessionId && mediaOpen && (
        <SessionMediaSheet
          open
          onClose={() => setMediaOpen(false)}
          sessionId={sessionId}
          directory={sessionDirectory ?? ''}
          revertMessageID={revertMessageID}
          onOpenPath={isRemoteServer && !sessionDirectory ? undefined : handleFileClick}
        />
      )}

      {isMobile && sessionId && usageOpen && (
        <SessionUsageSheet
          open
          onClose={() => setUsageOpen(false)}
          sessionId={sessionId}
        />
      )}

      {sideQuestion && sessionId && (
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

      {(!isRemoteServer || Boolean(sessionDirectory)) && (
        <FileBrowserSheet
          isOpen={!docked && fileBrowserOpen}
          onClose={handleFileBrowserClose}
          basePath={isRemoteServer ? sessionDirectory : workspaceBasePath}
          repoName={projectDisplayName}
          repoId={isRemoteServer ? undefined : repoId}
          initialSelectedFile={selectedFilePath}
          serverId={isRemoteServer ? serverId : undefined}
        />
      )}

      {sessionId && (
        <RepoSkillsDialog
          open={!docked && skillsDialogOpen}
          onOpenChange={setSkillsDialogOpen}
          repoId={repoId}
          sessionId={sessionId}
          directory={isRemoteServer ? sessionDirectory : repoDirectory}
          onSkillLoaded={handleSkillLoaded}
        />
      )}

      {!isRemoteServer && sessionId && (
        <ChangesWalkthroughSheet
          sessionId={sessionId}
          open={!docked && walkthroughOpen}
          onOpenChange={setWalkthroughOpen}
          sourceRequest={walkthroughSourceRequest}
          model={modelRef}
          onOpenSession={handleChildSessionClick}
        />
      )}

      <RepoMcpDialog
        open={!docked && mcpDialogOpen}
        onOpenChange={setMcpDialogOpen}
        directory={isRemoteServer ? sessionDirectory : repoDirectory}
      />

      {!isAssistantSession && !isRemoteServer && (
        <RepoActionsDialog
          repoId={repoId}
          directory={sessionDirectory}
          open={!docked && actionsDialogOpen}
          onOpenChange={setActionsDialogOpen}
        />
      )}

      {isRemoteServer
        ? sessionDirectory && (
          <RemoteSourceControlPanel
            serverId={serverId}
            directory={sessionDirectory}
            isOpen={!docked && sourceControlOpen}
            onClose={() => setSourceControlOpen(false)}
          />
        )
        : (
          <SourceControlPanel
            repoId={repoId}
            isOpen={!docked && sourceControlOpen}
            onClose={() => setSourceControlOpen(false)}
            currentBranch={repo?.currentBranch || repo?.branch || "main"}
            repoName={projectDisplayName}
          />
        )}

      <TerminalPanel
        target={isRemoteServer ? { kind: 'server', serverId } : { kind: 'repo', repoId }}
        directory={sessionDirectory}
        isOpen={!docked && terminalOpen}
        onClose={() => setTerminalOpen(false)}
      />

      {!isRemoteServer && (
        <PreviewPanel
          isOpen={!docked && previewOpen}
          onClose={() => setPreviewOpen(false)}
          directory={sessionDirectory}
        />
      )}

      {!isRemoteServer && (
        <ResetPermissionsDialog
          open={resetPermissionsOpen}
          onOpenChange={setResetPermissionsOpen}
          repoId={repoId}
        />
      )}

      {isMobile && (
        <>
          {isRemoteServer
            ? sessionDirectory && (
              <RemoteMultiRun
                serverId={serverId}
                directory={sessionDirectory}
                open={multiRunsOpen}
                onOpenChange={setMultiRunsOpen}
              />
            )
            : (
              <MultiRunSheet
                target={{ kind: 'repo', repoId }}
                directory={sessionDirectory}
                open={multiRunsOpen}
                onOpenChange={setMultiRunsOpen}
              />
            )}
          {!isRemoteServer && (
            <RepoSecretsDialog open={secretsOpen} onOpenChange={setSecretsOpen} repoId={repoId} />
          )}
          {isRemoteServer && sessionDirectory && (
            <ServerSchedulesDialog
              open={serverSchedulesOpen}
              onOpenChange={setServerSchedulesOpen}
              target={{ serverId, directory: sessionDirectory }}
            />
          )}
        </>
      )}
    </div>
  );
}
