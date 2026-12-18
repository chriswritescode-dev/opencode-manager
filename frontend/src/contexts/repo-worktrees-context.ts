import { createContext, useContext, useMemo } from 'react'
import { EventContext } from '@/contexts/event-context'
import type { ActiveWorktree } from '@/lib/activeWork'

const EMPTY_WORKTREES: ActiveWorktree[] = []
const EMPTY_SESSION_IDS: string[] = []

export const RepoWorktreesContext = createContext<ActiveWorktree[]>(EMPTY_WORKTREES)

export function usePendingInputSessionIDs(): string[] {
  const eventContext = useContext(EventContext)
  const pendingPermissionSessionIDs =
    eventContext?.permissions.pendingSessionIDs ?? EMPTY_SESSION_IDS
  const pendingFormSessionIDs = eventContext?.forms.pendingSessionIDs ?? EMPTY_SESSION_IDS

  return useMemo(
    () =>
      pendingPermissionSessionIDs.length === 0 && pendingFormSessionIDs.length === 0
        ? EMPTY_SESSION_IDS
        : [...pendingPermissionSessionIDs, ...pendingFormSessionIDs],
    [pendingPermissionSessionIDs, pendingFormSessionIDs],
  )
}

export function useRepoWorktreeList(): ActiveWorktree[] {
  return useContext(RepoWorktreesContext)
}
