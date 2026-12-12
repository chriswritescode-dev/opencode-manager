import { useState } from 'react'
import { LoaderCircle, WandSparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useMobile } from '@/hooks/useMobile'
import { useSessionStatusForSession } from '@/stores/sessionStatusStore'
import { useForms, usePermissions } from '@/contexts/event-context'
import { cn, shortenHomePath } from '@/lib/utils'

export interface SessionSheetHeroProps {
  title?: string
  project: string
  directory?: string
  branch?: string | null
  sessionId?: string
  saving: boolean
  onSavingChange: (saving: boolean) => void
  onRename: (title: string) => Promise<void>
  onAutoRename?: () => Promise<void>
}

function SessionStatusOrb({ sessionId }: { sessionId: string }) {
  const status = useSessionStatusForSession(sessionId)
  const permissions = usePermissions()
  const forms = useForms()
  const needsInput =
    permissions.pendingSessionIDs.includes(sessionId) || forms.pendingSessionIDs.includes(sessionId)
  const working = status.type === 'busy' || status.type === 'retry' || status.type === 'compact'
  const label = needsInput ? 'Needs your input' : working ? 'Working' : 'Idle'

  return (
    <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
      <span
        aria-hidden="true"
        className={cn(
          'size-2 rounded-full',
          needsInput ? 'bg-warning' : working ? 'bg-info' : 'bg-success',
        )}
      />
      <span>{label}</span>
    </span>
  )
}

export function SessionSheetHero({
  title,
  project,
  directory,
  branch,
  sessionId,
  saving,
  onSavingChange,
  onRename,
  onAutoRename,
}: SessionSheetHeroProps) {
  const isMobile = useMobile()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [renameFailed, setRenameFailed] = useState(false)
  const [autoRenaming, setAutoRenaming] = useState(false)

  const displayTitle = title?.trim() ? title : 'Untitled Session'
  const trimmedDraft = draft.trim()
  const canSave = trimmedDraft.length > 0 && !saving

  const startEditing = () => {
    setDraft(title ?? '')
    setEditing(true)
  }

  const cancelEditing = () => {
    setEditing(false)
    setRenameFailed(false)
  }

  const save = async () => {
    if (!canSave) return
    onSavingChange(true)
    setRenameFailed(false)
    try {
      await onRename(trimmedDraft)
      setEditing(false)
    } catch {
      setRenameFailed(true)
    } finally {
      onSavingChange(false)
    }
  }

  const handleAutoRename = async () => {
    if (!onAutoRename) return
    setAutoRenaming(true)
    try {
      await onAutoRename()
    } catch {
    } finally {
      setAutoRenaming(false)
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">Title</span>
        {isMobile && sessionId && <SessionStatusOrb sessionId={sessionId} />}
      </div>
      {editing ? (
        <>
          <input
            type="text"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              if (event.key !== 'Enter') return
              event.preventDefault()
              save()
            }}
            disabled={saving}
            aria-label="Session title"
            placeholder="Session title"
            autoFocus
            className="w-full min-w-0 rounded border border-border bg-background px-3 py-2 text-[16px] font-semibold outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:opacity-60 md:text-sm"
          />
          {renameFailed && <span className="text-xs text-destructive">Rename failed</span>}
          <div className="flex items-center gap-2 pt-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={cancelEditing}
              className={cn('flex-1', isMobile && 'min-h-11')}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={save}
              disabled={!canSave}
              className={cn('flex-1', isMobile && 'min-h-11')}
            >
              Save
            </Button>
          </div>
        </>
      ) : (
        <>
          <span className="select-text break-words text-sm">{displayTitle}</span>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={startEditing}
              className={cn('self-start', isMobile && 'min-h-11')}
            >
              Rename
            </Button>
            {isMobile && onAutoRename && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleAutoRename}
                disabled={autoRenaming}
                className="min-h-11"
              >
                {autoRenaming ? (
                  <LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
                ) : (
                  <WandSparkles aria-hidden="true" />
                )}
                {autoRenaming ? 'Renaming…' : 'Auto Rename'}
              </Button>
            )}
          </div>
        </>
      )}
      {isMobile && (
        <div className="flex min-w-0 flex-wrap items-center gap-2 pt-1 text-xs text-muted-foreground">
          <span className="min-w-0 truncate">
            {project}
            {directory ? ` · ${shortenHomePath(directory)}` : ''}
          </span>
          {branch && (
            <span className="max-w-full truncate rounded-full border border-border bg-card px-2 py-1 font-mono text-2xs text-muted-foreground">
              {branch}
            </span>
          )}
        </div>
      )}
    </div>
  )
}
