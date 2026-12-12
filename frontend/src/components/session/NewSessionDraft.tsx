import { useCallback, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import type { SessionInfo } from '@opencode-manager/shared/opencode'
import { Header } from '@/components/ui/header'
import { DrawerTriggerButton } from '@/components/navigation/DrawerTriggerButton'
import { PromptInput } from '@/components/message/PromptInput'
import { useSessionsAcrossDirectories } from '@/hooks/useOpenCode'
import { useNavigableRepos } from '@/hooks/useSidebarRepoGroups'
import { useRemoteProjectsByActivity } from '@/hooks/useRemoteProjects'
import { remoteProjectName } from '@/api/opencode'
import { useSidebarServerSelection } from '@/hooks/useSidebarServerSelection'
import { OpenCodeServerProvider } from '@/contexts/OpenCodeServerContext'
import { buildRepoByDirectory } from '@/components/navigation/sidebar-session-tree'
import { getSessionPath } from '@/lib/navigation'
import { getRepoDisplayName } from '@/lib/utils'
import { DRAFT_PROJECT_LIMIT, rankRecentProjects, type DraftProject } from './draftProjects'
import { DraftProjectStack } from './DraftProjectStack'
import type { PageCommandActions } from '@/lib/builtinCommands'

const DRAFT_SESSION_PREFIX = 'new-session:'

const draftSessionKey = (serverId: string) => `${DRAFT_SESSION_PREFIX}${serverId}`

const noopCommand = () => undefined

const DRAFT_COMMAND_ACTIONS: PageCommandActions = {
  showSessions: noopCommand,
  showModels: noopCommand,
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
  showMcp: noopCommand,
  showSkills: noopCommand,
  showSettings: noopCommand,
  connectProvider: noopCommand,
  showWalkthrough: noopCommand,
}

export function NewSessionDraft() {
  const navigate = useNavigate()
  const [serverId] = useSidebarServerSelection()
  const isLocal = serverId === LOCAL_OPENCODE_SERVER_ID
  const { repos } = useNavigableRepos(isLocal)
  const repoByDirectory = useMemo(() => buildRepoByDirectory(repos), [repos])
  const { data: sessions } = useSessionsAcrossDirectories([], {
    allDirectories: isLocal,
    limit: 50,
  })
  const { projects: remoteProjects, activityById } = useRemoteProjectsByActivity(serverId, {
    enabled: !isLocal,
  })
  const [selection, setSelection] = useState<{ serverId: string; key: string } | null>(null)
  const [composerFocused, setComposerFocused] = useState(false)
  const [promptHasContent, setPromptHasContent] = useState(false)

  const projects = useMemo<DraftProject[]>(() => {
    if (isLocal) {
      return rankRecentProjects(sessions, (session) => {
        const repo = repoByDirectory.get(session.location.directory)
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
  }, [activityById, isLocal, remoteProjects, repoByDirectory, sessions])

  const selectedKey = selection?.serverId === serverId ? selection.key : null
  const selected = projects.find((project) => project.key === selectedKey) ?? projects[0] ?? null

  const handleCreated = useCallback(
    (session: SessionInfo) => {
      const repo = isLocal ? repoByDirectory.get(session.location.directory) : undefined
      navigate(getSessionPath(repo?.id ?? selected?.key ?? '', session.id, { serverId }))
    },
    [isLocal, navigate, repoByDirectory, selected?.key, serverId],
  )

  const scrollToBottom = useCallback(() => {}, [])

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
          <div className="min-w-0">
            <Header.Title>New session</Header.Title>
            {selected && <p className="truncate text-xs text-muted-foreground">{selected.name}</p>}
          </div>
        </div>
      </Header>
      <div className="min-h-0 flex-1" />
      <div className="px-2 pb-safe">
        {selected && newSession ? (
          <>
            <DraftProjectStack
              projects={projects}
              selectedKey={selected.key}
              collapsed={composerFocused || promptHasContent}
              onSelect={(key) => setSelection({ serverId, key })}
            />
            <OpenCodeServerProvider serverId={serverId}>
              <PromptInput
                sessionID={draftSessionKey(serverId)}
                directory={selected.directory}
                goalDirectory={selected.directory}
                isSessionActive={false}
                isStreamingResponse={false}
                onScrollToBottom={scrollToBottom}
                commandActions={DRAFT_COMMAND_ACTIONS}
                onPromptChange={setPromptHasContent}
                onFocusChange={setComposerFocused}
                newSession={newSession}
              />
            </OpenCodeServerProvider>
          </>
        ) : (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">
            Open a project to start a session
          </p>
        )}
      </div>
    </div>
  )
}
