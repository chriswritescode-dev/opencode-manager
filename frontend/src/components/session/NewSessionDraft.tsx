import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import type { SessionInfo } from '@opencode-manager/shared/opencode'
import { Header } from '@/components/ui/header'
import {
  BottomSheet,
  BottomSheetContent,
  BottomSheetHeader,
} from '@/components/ui/bottom-sheet'
import { DrawerTriggerButton } from '@/components/navigation/DrawerTriggerButton'
import { PromptInput, type PromptInputHandle } from '@/components/message/PromptInput'
import { FileBrowserSheet } from '@/components/file-browser/FileBrowserSheet'
import { SourceControlPanel, RemoteSourceControlPanel } from '@/components/source-control'
import { TerminalPanel } from '@/components/terminal/TerminalPanel'
import { PreviewPanel } from '@/components/preview/PreviewPanel'
import { RepoMcpDialog } from '@/components/repo/RepoMcpDialog'
import { RepoSkillsDialog } from '@/components/repo/RepoSkillsDialog'
import { RepoSecretsDialog } from '@/components/secrets/RepoSecretsDialog'
import { RepoActionsDialog } from '@/components/repo/RepoActionsDialog'
import { ResetPermissionsDialog } from '@/components/repo/ResetPermissionsDialog'
import { SessionWorkspaceTools } from './details/SessionWorkspaceTools'
import { useSessionsAcrossDirectories } from '@/hooks/useOpenCode'
import { useNavigableRepos } from '@/hooks/useSidebarRepoGroups'
import { useOpenCodeProjects, useRemoteProjectsByActivity } from '@/hooks/useRemoteProjects'
import { remoteProjectName } from '@/api/opencode'
import { useSidebarServerSelection } from '@/hooks/useSidebarServerSelection'
import { useDialogParam } from '@/hooks/useDialogParam'
import { useTerminalDialogParam } from '@/hooks/useOpenTerminal'
import { useMobileDrawer } from '@/hooks/useMobileDrawer'
import { useSettingsDialog } from '@/hooks/useSettingsDialog'
import { OpenCodeServerProvider } from '@/contexts/OpenCodeServerContext'
import {
  buildRepoByDirectory,
  buildRepoByProjectId,
  resolveLocalSessionRepo,
} from '@/components/navigation/sidebar-session-tree'
import { getSessionPath } from '@/lib/navigation'
import { getRepoDisplayName } from '@/lib/utils'
import { DRAFT_PROJECT_LIMIT, rankRecentProjects, resolveDraftProject, type DraftProject } from './draftProjects'
import { DraftProjectStack } from './DraftProjectStack'
import { ProjectPickerSheet } from './ProjectPickerSheet'
import { readPreferredDirectory } from './newSessionDefault'
import type { Repo } from '@/api/types'
import type { PageCommandActions } from '@/lib/builtinCommands'

const DRAFT_SESSION_PREFIX = 'new-session:'

const draftSessionKey = (serverId: string) => `${DRAFT_SESSION_PREFIX}${serverId}`

const noopCommand = () => undefined

export function NewSessionDraft() {
  const navigate = useNavigate()
  const [serverId] = useSidebarServerSelection()
  const isLocal = serverId === LOCAL_OPENCODE_SERVER_ID
  const { repos } = useNavigableRepos(isLocal)
  const repoByDirectory = useMemo(() => buildRepoByDirectory(repos), [repos])
  const { projects: localProjects } = useOpenCodeProjects(LOCAL_OPENCODE_SERVER_ID, {
    enabled: isLocal,
  })
  const repoByProjectId = useMemo(
    () => (isLocal ? buildRepoByProjectId(repos, localProjects) : new Map<string, Repo>()),
    [isLocal, repos, localProjects],
  )
  const { data: sessions } = useSessionsAcrossDirectories([], {
    allDirectories: isLocal,
    limit: 50,
  })
  const { projects: remoteProjects, activityById } = useRemoteProjectsByActivity(serverId, {
    enabled: !isLocal,
  })
  const [selection, setSelection] = useState<{ serverId: string; project: DraftProject } | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [focusPromptAfterPicker, setFocusPromptAfterPicker] = useState(false)
  const [composerFocused, setComposerFocused] = useState(false)
  const [promptHasContent, setPromptHasContent] = useState(false)
  const [projectToolsOpen, setProjectToolsOpen] = useState(false)
  const [fileBrowserOpen, setFileBrowserOpen] = useDialogParam('files')
  const [mcpDialogOpen, setMcpDialogOpen] = useDialogParam('mcp')
  const [skillsDialogOpen, setSkillsDialogOpen] = useDialogParam('skills')
  const [secretsDialogOpen, setSecretsDialogOpen] = useDialogParam('secrets')
  const [sourceControlOpen, setSourceControlOpen] = useDialogParam('sourceControl')
  const [actionsDialogOpen, setActionsDialogOpen] = useDialogParam('actions')
  const [previewOpen, setPreviewOpen] = useDialogParam('preview')
  const [resetPermissionsOpen, setResetPermissionsOpen] = useDialogParam('resetPermissions')
  const [terminalOpen, setTerminalOpen] = useTerminalDialogParam()
  const { openDrawer } = useMobileDrawer()
  const { open: openSettings, openTab: openSettingsTab } = useSettingsDialog()
  const promptInputRef = useRef<PromptInputHandle>(null)

  useEffect(() => {
    if (pickerOpen || !focusPromptAfterPicker) return
    const timer = setTimeout(() => {
      setFocusPromptAfterPicker(false)
      promptInputRef.current?.focusPrompt()
    }, 0)
    return () => clearTimeout(timer)
  }, [pickerOpen, focusPromptAfterPicker])

  const draftCommandActions = useMemo<PageCommandActions>(() => ({
    showSessions: openDrawer,
    showModels: () => promptInputRef.current?.openModelPicker(),
    newSession: noopCommand,
    toggleDetails: noopCommand,
    exportSession: noopCommand,
    copyTranscript: noopCommand,
    compact: noopCommand,
    askSideQuestion: noopCommand,
    renameSession: noopCommand,
    forkSession: noopCommand,
    jumpToMessage: noopCommand,
    undo: noopCommand,
    redo: noopCommand,
    showMcp: () => setMcpDialogOpen(true),
    showSkills: () => setSkillsDialogOpen(true),
    showSettings: openSettings,
    connectProvider: () => openSettingsTab('providers'),
    showWalkthrough: noopCommand,
  }), [openDrawer, openSettings, openSettingsTab, setMcpDialogOpen, setSkillsDialogOpen])

  const projects = useMemo<DraftProject[]>(() => {
    if (isLocal) {
      return rankRecentProjects(sessions, (session) => {
        const repo = resolveLocalSessionRepo({ session, repoByDirectory, repoByProjectId })
        if (!repo) return null
        return { key: String(repo.id), name: getRepoDisplayName(repo), directory: repo.fullPath }
      })
    }
    return remoteProjects.slice(0, DRAFT_PROJECT_LIMIT).map((project) => ({
      key: project.id,
      name: remoteProjectName(project),
      directory: project.canonical,
      updatedAt: activityById.get(project.id) ?? project.time.updated,
    }))
  }, [activityById, isLocal, remoteProjects, repoByDirectory, repoByProjectId, sessions])

  const allProjects = useMemo<DraftProject[]>(() => {
    if (isLocal) {
      return repos.map((repo) => ({
        key: String(repo.id),
        name: getRepoDisplayName(repo),
        directory: repo.fullPath,
        updatedAt: repo.lastAccessedAt ?? repo.clonedAt,
      }))
    }
    return remoteProjects.map((project) => ({
      key: project.id,
      name: remoteProjectName(project),
      directory: project.canonical,
      updatedAt: activityById.get(project.id) ?? project.time.updated,
    }))
  }, [activityById, isLocal, remoteProjects, repos])

  const preferredDirectory = readPreferredDirectory(serverId)
  const preferredProject = useMemo(
    () =>
      preferredDirectory
        ? allProjects.find((project) => project.directory === preferredDirectory) ?? null
        : null,
    [allProjects, preferredDirectory],
  )
  const selectionForServer = selection?.serverId === serverId ? selection.project : null
  const selected = resolveDraftProject(projects, preferredProject, selectionForServer)
  const selectedRepo =
    isLocal && selected
      ? repos.find((repo) => String(repo.id) === selected.key)
      : undefined
  const selectedBranch = selectedRepo?.currentBranch || selectedRepo?.branch
  const stackProjects = useMemo(() => {
    if (!selected || projects.some((project) => project.key === selected.key)) return projects
    return [selected, ...projects]
  }, [projects, selected])

  const handleCreated = useCallback(
    (session: SessionInfo) => {
      const repo = isLocal ? repoByDirectory.get(session.location.directory) : undefined
      navigate(getSessionPath(repo?.id ?? selected?.key ?? '', session.id, { serverId }))
    },
    [isLocal, navigate, repoByDirectory, selected?.key, serverId],
  )

  const scrollToBottom = useCallback(() => {}, [])

  const handleSelectProject = useCallback(
    (key: string) => {
      const project =
        stackProjects.find((candidate) => candidate.key === key) ??
        allProjects.find((candidate) => candidate.key === key)
      if (!project) return
      setSelection({ serverId, project })
    },
    [allProjects, serverId, stackProjects],
  )

  const handlePickerSelect = useCallback(
    (project: DraftProject) => {
      setSelection({ serverId, project })
      setFocusPromptAfterPicker(true)
    },
    [serverId],
  )

  const newSession = useMemo(
    () =>
      selected
        ? { directory: selected.directory, serverId, onCreated: handleCreated }
        : undefined,
    [handleCreated, selected, serverId],
  )

  return (
    <div data-testid="new-session-draft" className="flex h-full min-h-0 flex-col">
      <Header>
        <div className="flex min-w-0 items-center gap-3">
          <DrawerTriggerButton className="md:hidden" />
          {selected ? (
            <button
              type="button"
              onClick={() => setProjectToolsOpen(true)}
              aria-label={`Project tools: ${selected.name}`}
              className="min-w-0 cursor-pointer text-left"
            >
              <Header.Title>New session</Header.Title>
              <p className="truncate text-xs text-muted-foreground">{selected.name}</p>
            </button>
          ) : (
            <div className="min-w-0">
              <Header.Title>New session</Header.Title>
            </div>
          )}
        </div>
      </Header>
      <div className="min-h-0 flex-1" />
      <div className="px-2 pb-safe">
        <DraftProjectStack
          projects={stackProjects}
          selectedKey={selected?.key ?? null}
          collapsed={composerFocused || promptHasContent}
          onSelect={handleSelectProject}
          onOpenPicker={() => setPickerOpen(true)}
        />
        {selected && newSession ? (
          <OpenCodeServerProvider serverId={serverId}>
            <PromptInput
              ref={promptInputRef}
              sessionID={draftSessionKey(serverId)}
              directory={selected.directory}
              goalDirectory={selected.directory}
              isSessionActive={false}
              isStreamingResponse={false}
              onScrollToBottom={scrollToBottom}
              commandActions={draftCommandActions}
              onPromptChange={setPromptHasContent}
              onFocusChange={setComposerFocused}
              newSession={newSession}
            />
          </OpenCodeServerProvider>
        ) : (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">
            Open a project to start a session
          </p>
        )}
      </div>
      <ProjectPickerSheet
        isOpen={pickerOpen}
        onClose={() => setPickerOpen(false)}
        serverId={serverId}
        selectedDirectory={selected?.directory ?? null}
        onSelect={handlePickerSelect}
      />
      {selected ? (
        <>
          <BottomSheet
            isOpen={projectToolsOpen}
            onClose={() => setProjectToolsOpen(false)}
            ariaLabel={`Project tools: ${selected.name}`}
          >
            <BottomSheetHeader title={selected.name}>
              <p className="truncate text-xs text-muted-foreground">
                {selectedBranch ? `${selectedBranch} · ${selected.directory}` : selected.directory}
              </p>
            </BottomSheetHeader>
            <BottomSheetContent>
              <SessionWorkspaceTools
                pathname={
                  isLocal && selectedRepo ? `/repos/${selectedRepo.id}` : `/servers/${serverId}/projects`
                }
                serverId={serverId}
                repoId={selectedRepo?.id}
                onClose={() => setProjectToolsOpen(false)}
              />
            </BottomSheetContent>
          </BottomSheet>
          <OpenCodeServerProvider serverId={serverId}>
            {isLocal && selectedRepo ? (
              <>
                <FileBrowserSheet
                  isOpen={fileBrowserOpen}
                  onClose={() => setFileBrowserOpen(false)}
                  basePath={selectedRepo.localPath}
                  repoName={selected.name}
                  repoId={selectedRepo.id}
                  allowNavigateAboveBase={true}
                />
                <SourceControlPanel
                  repoId={selectedRepo.id}
                  isOpen={sourceControlOpen}
                  onClose={() => setSourceControlOpen(false)}
                  currentBranch={selectedBranch || 'main'}
                  repoName={selected.name}
                />
                <TerminalPanel
                  target={{ kind: 'repo', repoId: selectedRepo.id }}
                  directory={selected.directory}
                  isOpen={terminalOpen}
                  onClose={() => setTerminalOpen(false)}
                />
                <PreviewPanel
                  isOpen={previewOpen}
                  onClose={() => setPreviewOpen(false)}
                  directory={selected.directory}
                />
                <RepoMcpDialog
                  open={mcpDialogOpen}
                  onOpenChange={setMcpDialogOpen}
                  directory={selected.directory}
                />
                <RepoSkillsDialog
                  open={skillsDialogOpen}
                  onOpenChange={setSkillsDialogOpen}
                  repoId={selectedRepo.id}
                  directory={selected.directory}
                />
                <RepoSecretsDialog
                  open={secretsDialogOpen}
                  onOpenChange={setSecretsDialogOpen}
                  repoId={selectedRepo.id}
                />
                <RepoActionsDialog
                  repoId={selectedRepo.id}
                  directory={selected.directory}
                  open={actionsDialogOpen}
                  onOpenChange={setActionsDialogOpen}
                />
                <ResetPermissionsDialog
                  open={resetPermissionsOpen}
                  onOpenChange={setResetPermissionsOpen}
                  repoId={selectedRepo.id}
                />
              </>
            ) : null}
            {!isLocal ? (
              <>
                <RemoteSourceControlPanel
                  serverId={serverId}
                  directory={selected.directory}
                  isOpen={sourceControlOpen}
                  onClose={() => setSourceControlOpen(false)}
                />
                <TerminalPanel
                  target={{ kind: 'server', serverId }}
                  directory={selected.directory}
                  isOpen={terminalOpen}
                  onClose={() => setTerminalOpen(false)}
                />
                <RepoMcpDialog
                  open={mcpDialogOpen}
                  onOpenChange={setMcpDialogOpen}
                  directory={selected.directory}
                />
                <RepoSkillsDialog
                  open={skillsDialogOpen}
                  onOpenChange={setSkillsDialogOpen}
                  directory={selected.directory}
                />
              </>
            ) : null}
          </OpenCodeServerProvider>
        </>
      ) : null}
    </div>
  )
}
