import { useEffect, useId, useRef, useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { PermissionReply, PermissionRequest } from '@opencode-manager/shared/opencode'
import { getPermissionAlwaysScope } from '@opencode-manager/shared/notifications'
import { cn } from '@/lib/utils'
import { showToast } from '@/lib/toast'
import { PermissionRequestDetails } from './PermissionRequestDetails'

interface PermissionRequestDialogProps {
  permission: PermissionRequest | null
  pendingCount: number
  isFromDifferentSession?: boolean
  sessionTitle?: string
  repoDirectory?: string | null
  onOpenSession?: () => void
  onRespond: (
    permissionID: string,
    sessionID: string,
    response: PermissionReply,
    message?: string,
  ) => Promise<void>
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

export function PermissionRequestDialog({
  permission,
  pendingCount,
  isFromDifferentSession,
  sessionTitle,
  repoDirectory,
  onOpenSession,
  onRespond,
  open: parentOpen,
  onOpenChange,
}: PermissionRequestDialogProps) {
  const [isLoading, setIsLoading] = useState(false)
  const [loadingAction, setLoadingAction] = useState<PermissionReply | null>(null)
  const [rejectReason, setRejectReason] = useState('')
  const reasonInputId = useId()
  const allowOnceRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    setRejectReason('')
  }, [permission?.id])

  if (!permission) return null
  if (parentOpen === false) return null

  const handleResponse = async (response: PermissionReply) => {
    setIsLoading(true)
    setLoadingAction(response)
    const message = response === 'reject' ? rejectReason.trim() : ''
    try {
      await onRespond(permission.id, permission.sessionID, response, message === '' ? undefined : message)
    } catch {
      showToast.error('Failed to respond to permission. Please try again.')
    } finally {
      setIsLoading(false)
      setLoadingAction(null)
    }
  }

  const alwaysScope = getPermissionAlwaysScope(permission)
  const hasMultiple = pendingCount > 1

  return (
    <Dialog open={parentOpen ?? true} onOpenChange={onOpenChange ?? (() => {})}>
      <DialogContent
        className="max-w-[calc(100vw-2rem)] sm:max-w-md p-4 sm:p-6"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          allowOnceRef.current?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 flex-wrap">
            <span>Permission Request</span>
            {hasMultiple && (
              <span className="text-xs font-normal text-muted-foreground bg-muted px-2 py-0.5 rounded-full whitespace-nowrap">
                +{pendingCount - 1} more
              </span>
            )}
          </DialogTitle>
        </DialogHeader>

        <PermissionRequestDetails
          permission={permission}
          isFromDifferentSession={isFromDifferentSession}
          sessionTitle={sessionTitle}
          repoDirectory={repoDirectory}
          onOpenSession={onOpenSession}
          phraseComponent={DialogDescription}
        >
          <div className="space-y-1.5">
            <label htmlFor={reasonInputId} className="text-xs font-medium text-muted-foreground">
              Reason (optional)
            </label>
            <Textarea
              id={reasonInputId}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Explain why this request is denied..."
              disabled={isLoading}
              className="min-h-[60px] text-[16px] sm:text-xs md:text-sm resize-none"
            />
          </div>
        </PermissionRequestDetails>

        <DialogFooter className="flex-col-reverse gap-2 sm:flex-row sm:gap-2 mt-2">
          <Button
            variant="outline"
            onClick={() => handleResponse('reject')}
            disabled={isLoading}
            className={cn(
              "w-full sm:flex-1 text-sm h-9 sm:h-10",
              loadingAction === 'reject' && "opacity-70"
            )}
          >
            {loadingAction === 'reject' ? 'Denying...' : 'Deny'}
          </Button>
          {alwaysScope && (
            <Button
              variant="secondary"
              onClick={() => handleResponse('always')}
              disabled={isLoading}
              className={cn(
                "w-full sm:flex-1 text-sm h-9 sm:h-10",
                loadingAction === 'always' && "opacity-70"
              )}
            >
              {loadingAction === 'always' ? 'Allowing...' : 'Allow Always'}
            </Button>
          )}
          <Button
            variant="default"
            onClick={() => handleResponse('once')}
            disabled={isLoading}
            ref={allowOnceRef}
            className={cn(
              "w-full sm:flex-1 text-sm h-9 sm:h-10",
              loadingAction === 'once' && "opacity-70"
            )}
          >
            {loadingAction === 'once' ? 'Allowing...' : 'Allow Once'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
