import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { ArrowUpToLine } from 'lucide-react'
import { getSessionPath } from '@/lib/navigation'
import { sessionQueryOptions } from '@/hooks/useOpenCode'
import { cn } from '@/lib/utils'
import { DrawerTriggerButton } from '@/components/navigation/DrawerTriggerButton'
import { useBackgroundSessionNotice } from './useBackgroundSessionNotice'

const MAX_PARENT_DEPTH = 4

export interface MobileSessionHeaderProps {
  sessionId: string
  title?: string
  projectName: string
  isBusy: boolean
  parentID?: string
  repoId: number
  serverId?: string
  onOpenDetails: () => void
  onBackToParent: () => void
  trailingAction?: ReactNode
}

function useMainSessionId(parentID: string | undefined, serverId: string | undefined): string | null {
  const level1 = useQuery({
    ...sessionQueryOptions(parentID, undefined, serverId),
    enabled: Boolean(parentID),
  })
  const level2 = useQuery({
    ...sessionQueryOptions(level1.data?.parentID, undefined, serverId),
    enabled: Boolean(level1.data?.parentID),
  })
  const level3 = useQuery({
    ...sessionQueryOptions(level2.data?.parentID, undefined, serverId),
    enabled: Boolean(level2.data?.parentID),
  })
  const level4 = useQuery({
    ...sessionQueryOptions(level3.data?.parentID, undefined, serverId),
    enabled: Boolean(level3.data?.parentID),
  })

  if (!parentID) return null
  const ancestors = [level1.data, level2.data, level3.data, level4.data].slice(0, MAX_PARENT_DEPTH)
  for (const ancestor of ancestors) {
    if (!ancestor) return null
    if (!ancestor.parentID) return ancestor.id
  }
  return level4.data?.parentID ?? null
}

export function MobileSessionHeader({
  sessionId,
  title,
  projectName,
  isBusy,
  parentID,
  repoId,
  serverId,
  onOpenDetails,
  onBackToParent,
  trailingAction,
}: MobileSessionHeaderProps) {
  const notice = useBackgroundSessionNotice(sessionId)
  const mainSessionId = useMainSessionId(parentID, serverId)
  const displayTitle = title?.trim() || 'Untitled Session'
  const isUntitled = !title?.trim()

  return (
    <header className="relative flex h-13 items-center gap-1 px-2">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-b from-background via-background/85 to-background/75 backdrop-blur-md [mask-image:linear-gradient(to_bottom,black_calc(100%_-_12px),transparent)]"
      />
      <div className="relative z-10 flex min-w-0 flex-1 items-center gap-1">
        <DrawerTriggerButton
          currentSessionId={sessionId}
          onBackToParent={parentID ? onBackToParent : undefined}
          notice={notice}
          className={notice ? 'max-w-[60%] shrink-0' : undefined}
        />
        <button
          type="button"
          onClick={onOpenDetails}
          aria-label={`Session details: ${displayTitle}`}
          className="flex min-w-0 flex-1 flex-col items-center justify-center px-1 text-center"
        >
          <span
            className={cn(
              'w-full truncate text-sm font-semibold text-foreground',
              isBusy && isUntitled && 'animate-pulse',
            )}
          >
            {displayTitle}
          </span>
          <span className="w-full truncate text-xs text-muted-foreground">{projectName}</span>
        </button>
        {parentID && mainSessionId && (
          <Link
            to={getSessionPath(repoId, mainSessionId, { serverId })}
            aria-label="Back to main session"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground transition-colors hover:bg-accent"
          >
            <ArrowUpToLine aria-hidden="true" className="h-5 w-5" />
          </Link>
        )}
        {trailingAction}
      </div>
    </header>
  )
}
