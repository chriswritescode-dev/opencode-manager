import { useState } from "react";
import { useParams, useNavigate, Navigate, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { repoQueryOptions } from "@/lib/repoQuery";
import { CornerUpLeft, GitBranch, Server, AppWindow } from "lucide-react";
import { Header } from "@/components/ui/header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { getServerProjectPath, getSessionListPath, getSessionPath } from '@/lib/navigation'

import { FileBrowserSheet } from "@/components/file-browser/FileBrowserSheet";
import { NotFoundState } from "@/components/ui/not-found-state";
import { useSession, useUpdateSession } from "@/hooks/useOpenCode";
import { useRepoActivity } from "@/hooks/useRepoActivity";
import { useRepoSiblings } from "@/hooks/useRepoSiblings";
import { useVcsInfo } from "@/hooks/useVcsInfo";
import { useShortcutActions } from "@/contexts/keyboard-shortcuts-context";
import { useMobile } from "@/hooks/useMobile";
import { useMobileTabBar } from "@/hooks/useMobileTabBar";
import { useToolPanelLayout } from "@/hooks/useToolPanelLayout";
import { useEffect, useCallback, useMemo } from "react";
import { showToast } from "@/lib/toast";
import { getWorkspaceFilePath } from "@/lib/markdownLinks";
import { getRepoDisplayName, getDirectoryName } from "@/lib/utils";
import { resolveSessionBranch } from "@/lib/activeWork";
import { RepoMcpDialog } from "@/components/repo/RepoMcpDialog";
import { ProjectActionsMenu } from "@/components/repo/ProjectActionsMenu";
import { RepoActionsDialog } from "@/components/repo/RepoActionsDialog";
import { ResetPermissionsDialog } from "@/components/repo/ResetPermissionsDialog";
import { RepoSkillsDialog } from "@/components/repo/RepoSkillsDialog";
import { findRemoteProjectForDirectory, remoteProjectName } from "@/api/opencode";
import { useOpenCodeServerId, isLocalOpenCodeServer } from "@/contexts/opencode-server-context";
import { useRemoteProjects } from "@/hooks/useRemoteProjects";
import { useSwipeNavigation } from "@/contexts/swipe-navigation-context";
import { useOpenCodeServers } from "@/hooks/useOpenCodeServers";
import type { PageCommandActions } from "@/lib/builtinCommands";
import type { SkillFileInfo } from "@opencode-manager/shared";
import { useModelSelection } from "@/hooks/useModelSelection";
import { PendingActionsGroup } from "@/components/notifications/PendingActionsGroup";
import { SourceControlPanel, RemoteSourceControlPanel } from "@/components/source-control";
import { TerminalPanel } from "@/components/terminal/TerminalPanel";
import { PreviewPanel } from "@/components/preview/PreviewPanel";
import { SessionDetailsSheet } from "@/components/session/SessionDetailsSheet";
import { useDialogParam } from "@/hooks/useDialogParam";
import { useTerminalDialogParam } from "@/hooks/useOpenTerminal";
import { SessionMoreButton } from "@/components/navigation/SessionMoreButton";
import { ChangesWalkthroughSheet, type WalkthroughSourceRequest } from "@/components/session/ChangesWalkthroughSheet";
import { ToolSidePanel } from "@/components/navigation/ToolSidePanel";
import { SessionChatPane } from "@/components/session/SessionChatPane";
import { FetchError } from "@/api/fetchWrapper";
import type { WalkthroughSource } from "@opencode-manager/shared/schemas";
import { useToolPanel } from "@/hooks/useToolPanel";
import { useWorkbench } from "@/components/workbench/workbench-context";
import type { WorkbenchTabInput } from "@/lib/workbench/workbenchReducer";
import { useForms } from "@/contexts/event-context";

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
  const [requestedWalkthroughSource, setRequestedWalkthroughSource] = useState<WalkthroughSourceRequest | null>(null);
  const [selectedFilePath, setSelectedFilePath] = useState<string | undefined>();

  const isMobile = useMobile();
  const workbench = useWorkbench();
  const { open: openMobileSheet } = useMobileTabBar();
  const { docked, showRail } = useToolPanelLayout();
  const sidePanel = useToolPanel(showRail);
  const { activeTool: activePanelTool, toggleTool: togglePanelTool } = sidePanel;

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
  const remoteProjectBackPath = isRemoteServer && sessionDirectory
    ? getServerProjectPath(serverId, sessionDirectory)
    : '/';

  useEffect(() => {
    if (!isRemoteServer) return;
    swipeNav?.setBackTarget(remoteProjectBackPath);
    return () => {
      swipeNav?.setBackTarget(null);
    };
  }, [isRemoteServer, remoteProjectBackPath, swipeNav]);

  const { data: repoSiblings } = useRepoSiblings(!isAssistantSession && !isRemoteServer && repo && !repo.isWorktree ? repoId : undefined);

  const { servers: linkedServers } = useOpenCodeServers({ enabled: isRemoteServer });

  const { projects: remoteProjects } = useRemoteProjects(serverId, { enabled: isRemoteServer });

  const remoteProject = useMemo(() => {
    if (!isRemoteServer || !sessionDirectory) return undefined;
    return findRemoteProjectForDirectory(remoteProjects, sessionDirectory);
  }, [isRemoteServer, remoteProjects, sessionDirectory]);

  const remoteProjectDisplayName = remoteProject ? remoteProjectName(remoteProject) : undefined;

  const sessionBranch = useMemo(
    () => (repo && !isAssistantSession ? resolveSessionBranch(repo, sessionDirectory, repoSiblings) : null),
    [repo, isAssistantSession, sessionDirectory, repoSiblings],
  );

  const { data: remoteVcsInfo } = useVcsInfo(sessionDirectory, serverId, { enabled: isRemoteServer });
  const headerBranch = isRemoteServer ? remoteVcsInfo?.branch.current ?? null : sessionBranch;

  const { data: session, isLoading: sessionLoading, error: sessionQueryError } = useSession(
    sessionId,
    sessionDirectory,
  );

  const { mutateAsync: updateSessionAsync } = useUpdateSession(sessionDirectory);

  const modelSelectionSession = useMemo(
    () => (sessionId ? { id: sessionId, agent: session?.agent, model: session?.model } : undefined),
    [sessionId, session?.agent, session?.model],
  );
  const { modelRef } = useModelSelection(sessionDirectory, modelSelectionSession);

  useEffect(() => {
    const directory = session?.location.directory;
    if (!sessionId || !directory) return;
    setResolvedSessionDirectory((current) => (
      current?.sessionId === sessionId && current.directory === directory
        ? current
        : { sessionId, directory }
    ));
  }, [sessionId, session?.location.directory]);

  const { forgetPendingActionsForSession } = useForms();

  useEffect(() => {
    if (!sessionId) return;
    if (!isSessionNotFoundError(sessionQueryError)) return;
    forgetPendingActionsForSession(sessionId);
  }, [sessionId, sessionQueryError, forgetPendingActionsForSession]);

  const workspaceBasePath = repo?.localPath;

  const handleShowSessionsDialog = useCallback(() => {
    if (isMobile) {
      openMobileSheet('sessions');
      return;
    }
    if (activePanelTool !== 'sessions') togglePanelTool('sessions');
  }, [isMobile, openMobileSheet, activePanelTool, togglePanelTool]);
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

  const handleCloseSession = useCallback(() => {
    if (isRemoteServer) {
      navigate(remoteProjectBackPath)
      return
    }
    const tab = new URLSearchParams(location.search).get('repoTab') ?? undefined;
    navigate(getSessionListPath(repoId, isAssistantSession, tab))
  }, [navigate, repoId, isAssistantSession, isRemoteServer, remoteProjectBackPath, location.search])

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

  const routeCommandActions = useMemo<Pick<PageCommandActions, 'showSessions' | 'showMcp' | 'showSkills' | 'showWalkthrough'>>(() => ({
    showSessions: handleShowSessionsDialog,
    showMcp: handleShowMcpDialog,
    showSkills: handleShowSkillsDialog,
    showWalkthrough: handleShowWalkthroughCommand,
  }), [handleShowSessionsDialog, handleShowMcpDialog, handleShowSkillsDialog, handleShowWalkthroughCommand]);

  useShortcutActions({
    sessions: handleShowSessionsDialog,
    closeSession: handleCloseSession,
  });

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

  const openInWorkbench = (withTerminal: boolean) => {
    if (!workbench || !sessionId || !sessionDirectory) return;
    const input: WorkbenchTabInput = {
      title: session?.title || 'Untitled Session',
      projectLabel: projectDisplayName,
      serverId,
      directory: sessionDirectory,
      repoId: isRemoteServer ? undefined : repoId,
      sessionId,
    };
    if (withTerminal) {
      input.terminalTarget = isRemoteServer
        ? { kind: 'server', serverId }
        : { kind: 'repo', repoId };
    }
    workbench.openSession(input);
  };

  return (
    <div
      className="h-full max-h-full overflow-hidden bg-gradient-to-br from-background via-background to-background flex flex-col"
    >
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
            <div className="flex items-center gap-1">
              {!isAssistantSession && !isRemoteServer && (
                <ProjectActionsMenu repoId={repoId} directory={sessionDirectory} />
              )}
              <PendingActionsGroup showScheduleReports={!isRemoteServer} />
            </div>
            {workbench && !isMobile && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Open in workbench"
                    className="h-10 w-10 text-muted-foreground hover:text-foreground sm:h-8 sm:w-8"
                  >
                    <AppWindow className="h-5 w-5 sm:h-4 sm:w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  <DropdownMenuItem disabled={!sessionDirectory} onSelect={() => openInWorkbench(false)}>
                    Chat
                  </DropdownMenuItem>
                  <DropdownMenuItem disabled={!sessionDirectory} onSelect={() => openInWorkbench(true)}>
                    Chat and terminal
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <SessionMoreButton />
          </Header.Actions>
        </Header>
      </div>

      <div className="flex flex-1 min-h-0">
        <SessionChatPane
          sessionId={sessionId}
          serverId={serverId}
          directory={sessionDirectory}
          repoId={repoId}
          shortcutScope="page"
          reportsVisibility
          autoPlayResponses
          autoOpenWalkthrough={docked && !isRemoteServer}
          onOpenSession={handleChildSessionClick}
          onFileClick={isRemoteServer ? undefined : handleFileClick}
          onOpenWalkthrough={handleShowWalkthrough}
          routeCommandActions={routeCommandActions}
        />
        {showRail && (
          <ToolSidePanel
            panel={sidePanel}
            repoId={isRemoteServer ? undefined : repoId}
            sessionId={sessionId}
            directory={sessionDirectory}
            filesBasePath={workspaceBasePath}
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
      />

      {!isRemoteServer && (
        <FileBrowserSheet
          isOpen={!docked && fileBrowserOpen}
          onClose={handleFileBrowserClose}
          basePath={workspaceBasePath}
          repoName={projectDisplayName}
          repoId={repoId}
          initialSelectedFile={selectedFilePath}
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
    </div>
  );
}
