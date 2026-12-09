import { useCallback, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { SessionChatPane } from '@/components/session/SessionChatPane'
import { TerminalWorkspace } from '@/components/terminal/TerminalPanel'
import type { PageCommandActions } from '@/lib/builtinCommands'
import { getSessionPath, withQueryParam } from '@/lib/navigation'
import { cn } from '@/lib/utils'
import { resolvePaneLayout, workbenchTabKind, type WorkbenchTab } from '@/lib/workbench/workbenchReducer'
import { useWorkbench } from './workbench-context'

type RouteCommandActions = Pick<
  PageCommandActions,
  'showSessions' | 'showMcp' | 'showSkills' | 'showWalkthrough'
>

export function WorkbenchPaneBody({ tab }: { tab: WorkbenchTab }) {
  const workbench = useWorkbench()
  const navigate = useNavigate()
  const sessionId = tab.sessionId
  const terminalTarget = tab.terminalTarget
  const kind = workbenchTabKind(tab)
  const layout = resolvePaneLayout(tab)

  const routeCommandActions = useMemo<RouteCommandActions>(() => {
    const openPanel = (panel: string) => {
      if (sessionId === undefined) return
      const path = getSessionPath(tab.repoId ?? 0, sessionId, { serverId: tab.serverId })
      navigate(withQueryParam(path, 'panel', panel))
    }
    return {
      showSessions: () => openPanel('sessions'),
      showMcp: () => openPanel('mcp'),
      showSkills: () => openPanel('skills'),
      showWalkthrough: () => openPanel('walkthrough'),
    }
  }, [navigate, sessionId, tab.repoId, tab.serverId])

  const updateTab = workbench?.updateTab
  const handleOpenSession = useCallback(
    (id: string) => updateTab?.(tab.id, { sessionId: id }),
    [updateTab, tab.id],
  )
  const handleSessionTitleChange = useCallback(
    (title: string) => updateTab?.(tab.id, { title }),
    [updateTab, tab.id],
  )
  const handleTerminalIdChange = useCallback(
    (id: string | null) => updateTab?.(tab.id, { terminalId: id ?? undefined }),
    [updateTab, tab.id],
  )
  const handleLastTerminalExited = useCallback(
    () => updateTab?.(tab.id, { terminalTarget: undefined, terminalId: undefined }),
    [updateTab, tab.id],
  )

  if (!workbench) return null

  const split = kind === 'paired' && layout === 'split'
  const showChat = sessionId !== undefined && layout !== 'terminal'
  const showTerminal = terminalTarget !== undefined && layout !== 'chat'

  return (
    <div
      data-workbench-pane={tab.id}
      className="flex h-full min-h-0 w-full"
      onPointerDownCapture={() => {
        if (tab.mode === 'floating') workbench.raise(tab.id)
      }}
      onFocusCapture={() => {
        if (tab.mode === 'floating') workbench.raise(tab.id)
      }}
    >
      <div
        className={cn(
          'grid min-h-0 flex-1',
          split ? 'grid-cols-2 divide-x divide-border' : 'grid-cols-1',
        )}
      >
        {sessionId !== undefined && (
          <div
            data-workbench-pane-chat
            className={cn('min-h-0 min-w-0 overflow-hidden', showChat ? 'flex flex-col' : 'hidden')}
          >
            <SessionChatPane
              sessionId={sessionId}
              serverId={tab.serverId}
              directory={tab.directory}
              repoId={tab.repoId ?? 0}
              shortcutScope="pane"
              reportsVisibility={false}
              autoPlayResponses={false}
              autoOpenWalkthrough={false}
              onOpenSession={handleOpenSession}
              onSessionTitleChange={handleSessionTitleChange}
              routeCommandActions={routeCommandActions}
            />
          </div>
        )}
        {terminalTarget !== undefined && (
          <div
            data-workbench-pane-terminal
            className={cn(
              'min-h-0 min-w-0 overflow-hidden',
              showTerminal ? 'flex flex-col' : 'hidden',
            )}
          >
            <TerminalWorkspace
              target={terminalTarget}
              directory={tab.directory}
              isOpen
              terminalId={tab.terminalId ?? null}
              onTerminalIdChange={handleTerminalIdChange}
              onLastTerminalExited={handleLastTerminalExited}
            />
          </div>
        )}
      </div>
    </div>
  )
}
