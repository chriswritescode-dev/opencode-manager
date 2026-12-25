import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  Loader2,
  MessageCircleQuestion,
  Send,
  ShieldAlert,
} from 'lucide-react'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import {
  assistantText,
  type FormAnswer,
  type PermissionReply,
  type SessionMessageInfo,
} from '@opencode-manager/shared/opencode'
import { getPermissionAlwaysScope } from '@opencode-manager/shared/notifications'
import { listAgents, listSessionMessages, sendPrompt } from '@/api/opencode'
import { isLocalOpenCodeServer } from '@/contexts/opencode-server-context'
import { useEventContext, usePermissions } from '@/contexts/event-context'
import { useAuth } from '@/hooks/useAuth'
import { useMobile } from '@/hooks/useMobile'
import { useSettings } from '@/hooks/useSettings'
import { useVisualViewport } from '@/hooks/useVisualViewport'
import { sessionQueryOptions } from '@/hooks/useOpenCode'
import {
  collectActiveRootSessionIds,
  collectExcludedAutomatedAgentIds,
  createBackgroundSessionPopupQueue,
  isAutomatedBackgroundSession,
  isPopupSurfaceReady,
  resolveRootSessionIdFromParents,
  type BackgroundPopupItem,
  type BackgroundPopupQueue,
} from '@/lib/backgroundSessionPopupQueue'
import { serverScopedKey } from '@/lib/serverScope'
import { showToast } from '@/lib/toast'
import { attentionKey, useSessionAttentionStore } from '@/stores/sessionAttentionStore'
import { useSessionStatus } from '@/stores/sessionStatusStore'
import { useVoiceConversationStore } from '@/stores/voiceConversationStore'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { BottomSheet } from '@/components/ui/bottom-sheet'
import { Button } from '@/components/ui/button'
import { ErrorBanner } from '@/components/ui/error-banner'
import { Textarea } from '@/components/ui/textarea'
import { PermissionRequestDialog } from '@/components/session/PermissionRequestDialog'
import { PermissionRequestDetails } from '@/components/session/PermissionRequestDetails'
import { FormPrompt } from '@/components/session/FormPrompt'
import { DictationButton } from '@/components/message/DictationButton'
import { TextPart } from '@/components/message/TextPart'

interface SessionPopupDialogProps {
  quietMs?: number
}

export function SessionPopupDialog({ quietMs }: SessionPopupDialogProps = {}) {
  const isMobile = useMobile()
  const { isAuthenticated } = useAuth()
  const { preferences, isLoading: isSettingsLoading } = useSettings('default', { enabled: isAuthenticated })
  const popupsEnabled = isAuthenticated && !isSettingsLoading && (preferences?.backgroundSessionPopups ?? true)
  const popupFilters = preferences?.backgroundSessionPopupFilters
  const voiceActive = useVoiceConversationStore((state) => state.activeVoiceCount > 0)
  const sessionParents = useSessionStatus((state) => state.parents)
  const queryClient = useQueryClient()
  const { permissions, forms, subscribeExecutionEvents, getSessionDirectory } = useEventContext()
  const [activeItem, setActiveItem] = useState<BackgroundPopupItem | null>(null)

  const hasViewedDesktopPermission = !isMobile
    && permissions.showDialog
    && permissions.current !== null
    && !permissions.currentIsFromDifferentSession
    && permissions.viewedSessionId !== null

  const popupsEnabledRef = useRef(popupsEnabled)
  const popupFiltersRef = useRef(popupFilters)
  const viewedSessionIdRef = useRef(permissions.viewedSessionId)
  const isMobileRef = useRef(isMobile)
  const voiceActiveRef = useRef(voiceActive)
  const hasViewedDesktopPermissionRef = useRef(hasViewedDesktopPermission)
  const pendingPermissionSessionIDsRef = useRef(permissions.pendingSessionIDs)
  const pendingFormSessionIDsRef = useRef(forms.pendingSessionIDs)

  popupsEnabledRef.current = popupsEnabled
  popupFiltersRef.current = popupFilters
  viewedSessionIdRef.current = permissions.viewedSessionId
  isMobileRef.current = isMobile
  voiceActiveRef.current = voiceActive
  hasViewedDesktopPermissionRef.current = hasViewedDesktopPermission
  pendingPermissionSessionIDsRef.current = permissions.pendingSessionIDs
  pendingFormSessionIDsRef.current = forms.pendingSessionIDs

  const queueRef = useRef<BackgroundPopupQueue | null>(null)
  const getQueue = useCallback(() => {
    if (queueRef.current === null) {
      queueRef.current = createBackgroundSessionPopupQueue({
        isEnabled: () => popupsEnabledRef.current,
        isViewed: (sessionID, rootID) => {
          const viewedSessionId = viewedSessionIdRef.current
          if (viewedSessionId === null) return false
          if (rootID === viewedSessionId) return true
          const parents = useSessionStatus.getState().parents
          const visited = new Set<string>()
          let currentID: string | null = sessionID
          while (currentID !== null && !visited.has(currentID)) {
            if (currentID === viewedSessionId) return true
            visited.add(currentID)
            currentID = parents.get(currentID) ?? null
          }
          return false
        },
        isMuted: (serverId, rootID) => {
          const record = useSessionAttentionStore.getState().records[attentionKey(serverId, rootID)]
          return record?.muted === true || record?.hidden === true
        },
        resolveRootSessionId: (sessionID) =>
          resolveRootSessionIdFromParents(sessionID, useSessionStatus.getState().parents),
        getActiveRootSessionIds: () => {
          const state = useSessionStatus.getState()
          return collectActiveRootSessionIds({
            statuses: state.statuses,
            runningShells: state.runningShells,
            pendingPermissionSessionIDs: pendingPermissionSessionIDsRef.current,
            pendingFormSessionIDs: pendingFormSessionIDsRef.current,
            parents: state.parents,
          })
        },
        isSurfaceReady: () =>
          !hasViewedDesktopPermissionRef.current
          && isPopupSurfaceReady({
            isMobile: isMobileRef.current,
            voiceActive: voiceActiveRef.current,
          }),
        canNotifyBlocked: () => document.querySelector('[data-session-popup]') === null,
        onChange: (active) => setActiveItem(active),
        onNotifyBlocked: (item) => {
          showToast.info(blockedNotificationTitle(item), {
            action: {
              label: 'View',
              onClick: () => {
                if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
                queueRef.current?.openNow(item.key)
              },
            },
          })
        },
        quietMs,
      })
    }
    return queueRef.current
  }, [quietMs])

  useEffect(() => {
    getQueue()
    return () => {
      queueRef.current?.dispose()
      queueRef.current = null
    }
  }, [getQueue])

  useEffect(() => {
    getQueue().syncPending(permissions.items, forms.items)
  }, [getQueue, permissions.items, forms.items, popupsEnabled, permissions.viewedSessionId])

  useEffect(() => {
    let disposed = false
    const finishTokens = new Map<string, number>()
    const bumpToken = (sessionID: string) => {
      const token = (finishTokens.get(sessionID) ?? 0) + 1
      finishTokens.set(sessionID, token)
      return token
    }
    const unsubscribe = subscribeExecutionEvents((event) => {
      const queue = getQueue()
      if (event.type === 'started') {
        bumpToken(event.sessionID)
        queue.onExecutionStarted(event.sessionID)
      } else if (event.type === 'succeeded' || event.type === 'failed') {
        const rootID = resolveRootSessionIdFromParents(event.sessionID, useSessionStatus.getState().parents)
        if (event.sessionID !== rootID) return
        const token = bumpToken(event.sessionID)
        const cachedHelpers = queryClient.getQueryData<string[]>(['change-walkthrough-helper-sessions'])
        if (cachedHelpers?.includes(rootID)) return
        const directory =
          getSessionDirectory(event.sessionID) ?? getSessionDirectory(rootID) ?? event.directory
        const error = event.type === 'failed' ? event.error : undefined
        void (async () => {
          const session = await queryClient
            .fetchQuery(sessionQueryOptions(rootID, directory ?? undefined, event.serverId))
            .catch(() => null)
          if (disposed || finishTokens.get(event.sessionID) !== token) return
          if (session !== null) {
            if (isAutomatedBackgroundSession(session, { filters: popupFiltersRef.current })) return
            if (session.agent !== undefined && session.agent !== '') {
              const agentDirectory = session.location?.directory ?? directory
              const agents = await queryClient
                .fetchQuery({
                  queryKey: serverScopedKey(['opencode', 'agents', agentDirectory], event.serverId),
                  queryFn: () => listAgents(agentDirectory, event.serverId),
                  staleTime: 5 * 60_000,
                })
                .catch(() => undefined)
              if (disposed || finishTokens.get(event.sessionID) !== token) return
              if (
                isAutomatedBackgroundSession(session, {
                  excludedAgentIds: collectExcludedAutomatedAgentIds(agents),
                  filters: popupFiltersRef.current,
                })
              ) {
                return
              }
            }
          }
          queue.onExecutionFinished(event.sessionID, event.serverId, error)
        })()
      } else if (event.type === 'interrupted') {
        bumpToken(event.sessionID)
        queue.onExecutionInterrupted(event.sessionID)
      } else if (event.type === 'deleted') {
        finishTokens.delete(event.sessionID)
        queue.onSessionDeleted(event.sessionID)
      }
    })
    return () => {
      disposed = true
      finishTokens.clear()
      unsubscribe()
    }
  }, [getQueue, getSessionDirectory, queryClient, subscribeExecutionEvents])

  useEffect(() => {
    getQueue().refresh()
  }, [
    getQueue,
    permissions.viewedSessionId,
    popupsEnabled,
    isMobile,
    voiceActive,
    hasViewedDesktopPermission,
    sessionParents,
  ])

  useEffect(() => {
    const handleVisibilityChange = () => queueRef.current?.refresh()
    let focusTimer: ReturnType<typeof setTimeout> | null = null
    const handleFocusOut = () => {
      if (focusTimer !== null) clearTimeout(focusTimer)
      focusTimer = setTimeout(() => {
        focusTimer = null
        queueRef.current?.refresh()
      }, 0)
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    document.addEventListener('focusout', handleFocusOut)
    return () => {
      if (focusTimer !== null) clearTimeout(focusTimer)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      document.removeEventListener('focusout', handleFocusOut)
    }
  }, [])

  if (hasViewedDesktopPermission) {
    return <DesktopPermissionDialog />
  }

  if (activeItem === null) {
    return null
  }

  return (
    <ActiveSessionPopup
      key={activeItem.key}
      item={activeItem}
      isMobile={isMobile}
      onDismiss={() => queueRef.current?.dismissActive()}
      onComplete={() => queueRef.current?.completeActive(activeItem.key)}
    />
  )
}

function blockedNotificationTitle(item: BackgroundPopupItem): string {
  if (item.kind === 'permission') return 'Permission needed'
  if (item.kind === 'form') return 'Question waiting'
  return item.error ? 'Session failed' : 'Session finished'
}

function DesktopPermissionDialog() {
  const { getRepoIdForSession } = useEventContext()
  const {
    current: currentPermission,
    pendingCount,
    respond: replyToPermission,
    showDialog,
    setShowDialog,
    navigateToCurrent,
    viewedSessionId,
    currentDirectory,
    currentIsFromDifferentSession,
  } = usePermissions()
  const isRemotePermission = currentPermission !== null && !isLocalOpenCodeServer(currentPermission.serverId)
  const { data: session } = useQuery(
    sessionQueryOptions(
      currentPermission?.sessionID,
      currentDirectory ?? undefined,
      currentPermission?.serverId ?? LOCAL_OPENCODE_SERVER_ID,
    ),
  )
  const canOpenCurrentSession = currentPermission !== null
    && (isRemotePermission || getRepoIdForSession(currentPermission.sessionID) !== null)
    && (currentIsFromDifferentSession || viewedSessionId === null)

  return (
    <PermissionRequestDialog
      permission={currentPermission}
      pendingCount={pendingCount}
      isFromDifferentSession={currentIsFromDifferentSession}
      sessionTitle={session?.title ?? undefined}
      repoDirectory={currentDirectory}
      onOpenSession={canOpenCurrentSession ? navigateToCurrent : undefined}
      onRespond={replyToPermission}
      open={showDialog}
      onOpenChange={setShowDialog}
    />
  )
}

interface SessionPopupSurfaceProps {
  open: boolean
  isMobile: boolean
  ariaLabel: string
  title: ReactNode
  meta: ReactNode
  body: ReactNode
  footer?: ReactNode
  onDismiss: () => void
  onOpenAutoFocus?: (event: Event) => void
}

function SessionPopupSurface({
  open,
  isMobile,
  ariaLabel,
  title,
  meta,
  body,
  footer,
  onDismiss,
  onOpenAutoFocus,
}: SessionPopupSurfaceProps) {
  const { keyboardHeight } = useVisualViewport({ enabled: open && isMobile })

  if (isMobile) {
    return (
      <BottomSheet
        isOpen={open}
        onClose={onDismiss}
        heightClass="max-h-[88dvh] h-auto"
        ariaLabel={ariaLabel}
      >
        <div
          data-session-popup
          className="flex min-h-0 flex-1 flex-col"
          style={keyboardHeight > 0 ? { paddingBottom: `${keyboardHeight}px` } : undefined}
        >
          <div className="shrink-0 border-b border-border/70 px-4 pb-3 pt-1">
            <h2 className="flex min-w-0 items-center gap-2 text-base font-semibold leading-tight text-foreground">
              {title}
            </h2>
            {meta}
          </div>
          <div className="flex min-h-0 flex-1 flex-col">{body}</div>
          {footer && (
            <div className="shrink-0 border-t border-border/70 bg-background px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
              {footer}
            </div>
          )}
        </div>
      </BottomSheet>
    )
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onDismiss()
      }}
    >
      <DialogContent
        data-session-popup
        keyboardAware
        onEscapeKeyDown={(event) => {
          if (event.target instanceof Element && event.target.hasAttribute('data-form-custom-input')) {
            event.preventDefault()
          }
        }}
        onOpenAutoFocus={onOpenAutoFocus}
        className="max-w-[calc(100vw-2rem)] sm:max-w-xl max-h-[85dvh] flex flex-col gap-0 p-0 overflow-hidden rounded-xl border border-border/70"
      >
        <div className="shrink-0 border-b border-border/70 bg-muted/40 px-5 pt-4 pb-3.5 pr-10">
          <DialogTitle className="flex min-w-0 items-center gap-2 text-base font-semibold leading-tight">
            {title}
          </DialogTitle>
          {meta}
        </div>
        <div className="flex min-h-0 flex-1 flex-col">{body}</div>
        {footer && (
          <div className="shrink-0 border-t border-border/70 bg-muted/40 px-5 py-3.5">
            {footer}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

interface ActiveSessionPopupProps {
  item: BackgroundPopupItem
  isMobile: boolean
  onDismiss: () => void
  onComplete: () => void
}

function ActiveSessionPopup({
  item,
  isMobile,
  onDismiss,
  onComplete,
}: ActiveSessionPopupProps) {
  const {
    getRepoIdForSession,
    navigateToSession,
    getSessionDirectory,
    permissions,
    forms,
  } = useEventContext()
  const directory = getSessionDirectory(item.sessionID) ?? getSessionDirectory(item.rootID)
  const { data: rootSession } = useQuery(
    sessionQueryOptions(item.rootID, directory ?? undefined, item.serverId),
  )
  const requesterOptions = sessionQueryOptions(
    item.sessionID,
    directory ?? undefined,
    item.serverId,
  )
  const { data: requesterSession } = useQuery({
    ...requesterOptions,
    enabled: item.sessionID !== item.rootID,
  })
  const { data: previewData, isLoading: previewLoading, isError: previewError } = useQuery({
    queryKey: serverScopedKey(['opencode', 'session-popup-preview', item.rootID], item.serverId),
    queryFn: () => listSessionMessages(item.rootID, { limit: 50 }, item.serverId),
    staleTime: 0,
    enabled: item.kind === 'finished',
  })

  const [reason, setReason] = useState('')
  const [isResponding, setIsResponding] = useState(false)
  const [replyDraft, setReplyDraft] = useState('')
  const [isSending, setIsSending] = useState(false)
  const allowOnceRef = useRef<HTMLButtonElement>(null)
  const reasonInputId = useId()

  const permissionId = item.kind === 'permission' ? item.permission.id : null
  useEffect(() => {
    setReason('')
  }, [permissionId])

  const title = item.kind === 'permission'
    ? 'Permission Request'
    : item.kind === 'form'
      ? item.form.title || 'Question waiting'
      : item.error
        ? 'Session failed'
        : 'Session finished'

  const sessionTitle = rootSession?.title || `Session ${item.rootID.slice(0, 8)}...`
  const projectLabel = directory ? directory.split('/').filter(Boolean).pop() ?? directory : null
  const contextText = projectLabel ? `${projectLabel} · ${sessionTitle}` : sessionTitle
  const subagentTitle = item.sessionID !== item.rootID && requesterSession?.title
    ? requesterSession.title
    : null
  const navigableSessionID = item.kind === 'finished' ? item.rootID : item.sessionID
  const canOpenSession = !isLocalOpenCodeServer(item.serverId)
    || getRepoIdForSession(navigableSessionID) !== null

  const markViewed = () => {
    useSessionAttentionStore.getState().markViewed(item.serverId, item.rootID, Date.now())
  }

  const handleOpenSession = () => {
    markViewed()
    onComplete()
    navigateToSession(navigableSessionID, item.serverId)
  }

  const respondToPermission = async (response: PermissionReply) => {
    if (item.kind !== 'permission') return
    setIsResponding(true)
    const message = response === 'reject' ? reason.trim() : ''
    try {
      await permissions.respond(
        item.permission.id,
        item.permission.sessionID,
        response,
        message === '' ? undefined : message,
      )
      onComplete()
    } catch {
      showToast.error('Failed to respond to permission. Please try again.')
    } finally {
      setIsResponding(false)
    }
  }

  const handleFormReply = async (formID: string, answer: FormAnswer) => {
    await forms.reply(formID, answer)
    markViewed()
    onComplete()
  }

  const handleFormCancel = async (formID: string) => {
    await forms.cancel(formID)
    markViewed()
    onComplete()
  }

  const trimmedReply = replyDraft.trim()
  const handleSendReply = async () => {
    if (item.kind !== 'finished' || trimmedReply === '' || isSending) return
    setIsSending(true)
    try {
      await sendPrompt({ sessionID: item.rootID, text: trimmedReply }, item.serverId)
      useSessionStatus.getState().setOptimisticActive(item.rootID)
      markViewed()
      setReplyDraft('')
      onComplete()
    } catch {
      showToast.error('Failed to send reply. Please try again.')
    } finally {
      setIsSending(false)
    }
  }

  let onOpenAutoFocus: ((event: Event) => void) | undefined
  let body: ReactNode
  let footer: ReactNode

  if (item.kind === 'permission') {
    const alwaysScope = getPermissionAlwaysScope(item.permission)
    onOpenAutoFocus = isMobile
      ? undefined
      : (event) => {
          event.preventDefault()
          allowOnceRef.current?.focus()
        }
    body = (
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3.5 sm:px-5 sm:py-4 space-y-3">
        <PermissionRequestDetails
          permission={item.permission}
          showSessionInfo={false}
          phraseComponent={isMobile ? undefined : DialogDescription}
        >
          <div className="space-y-1.5">
            <label htmlFor={reasonInputId} className="text-xs font-medium text-muted-foreground">
              Reason (optional)
            </label>
            <div className="flex items-start gap-2">
              <Textarea
                id={reasonInputId}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder="Explain why this request is denied..."
                disabled={isResponding}
                className="flex-1 min-h-[60px] text-[16px] sm:text-xs md:text-sm resize-none"
              />
              <DictationButton
                allowDesktop
                disabled={isResponding}
                className="sm:min-h-9 sm:min-w-9"
                onTranscribed={(text) => setReason((previous) => appendTranscribed(previous, text))}
              />
            </div>
          </div>
        </PermissionRequestDetails>
      </div>
    )
    footer = (
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button
          type="button"
          variant="outline"
          onClick={() => void respondToPermission('reject')}
          disabled={isResponding}
          className="h-11 w-full sm:h-9 sm:w-auto sm:flex-1"
        >
          Deny
        </Button>
        {alwaysScope && (
          <Button
            type="button"
            variant="secondary"
            onClick={() => void respondToPermission('always')}
            disabled={isResponding}
            className="h-11 w-full sm:h-9 sm:w-auto sm:flex-1"
          >
            Allow Always
          </Button>
        )}
        <Button
          type="button"
          variant="default"
          ref={allowOnceRef}
          onClick={() => void respondToPermission('once')}
          disabled={isResponding}
          className="h-11 w-full sm:h-9 sm:w-auto sm:flex-1"
        >
          Allow Once
        </Button>
      </div>
    )
  } else if (item.kind === 'form') {
    body = (
      <div className="flex min-h-0 flex-1 flex-col px-4 py-3.5 sm:px-5 sm:py-4">
        <FormPrompt
          key={item.form.id}
          form={item.form}
          variant="dialog"
          onReply={handleFormReply}
          onCancel={handleFormCancel}
        />
      </div>
    )
    footer = undefined
  } else {
    const lastMessageText = lastAssistantMessageText(previewData?.messages ?? [])
    body = (
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3.5 sm:px-5 sm:py-4 space-y-3">
        {item.error && <ErrorBanner summary={item.error} />}
        <div className="rounded-xl border border-border/70 bg-muted/40 px-3.5 py-3">
          {previewLoading ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Loading last message…</span>
            </div>
          ) : previewError ? (
            <p className="text-sm text-muted-foreground">Could not load the last message</p>
          ) : lastMessageText === null ? (
            <p className="text-sm text-muted-foreground">No message text</p>
          ) : (
            <TextPart text={lastMessageText} />
          )}
        </div>
      </div>
    )
    footer = (
      <div className="space-y-2">
        <div className="flex items-start gap-2">
          <Textarea
            aria-label="Reply to session"
            placeholder="Reply to session…"
            rows={2}
            autoFocus={!isMobile}
            value={replyDraft}
            onChange={(event) => setReplyDraft(event.target.value)}
            onKeyDown={(event) => {
              if (isMobile) return
              if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
              event.preventDefault()
              void handleSendReply()
            }}
            className="flex-1 text-[16px] sm:text-sm resize-none"
          />
          <DictationButton
            allowDesktop
            disabled={isSending}
            className="sm:min-h-9 sm:min-w-9"
            onTranscribed={(text) => setReplyDraft((previous) => appendTranscribed(previous, text))}
          />
        </div>
        <div className="flex items-center gap-2">
          <span className="hidden sm:inline text-xs text-muted-foreground">
            Enter to send · Shift+Enter for new line
          </span>
          <div className="ml-auto flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={onDismiss}
              className="h-11 sm:h-9"
            >
              Dismiss
            </Button>
            <Button
              type="button"
              variant="default"
              onClick={() => void handleSendReply()}
              disabled={isSending || trimmedReply === ''}
              className="h-11 sm:h-9 gap-1.5"
            >
              {isSending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              Send
            </Button>
          </div>
        </div>
      </div>
    )
  }

  const meta = (
    <div className="mt-2 flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
      <span className="min-w-0 truncate">{contextText}</span>
      {subagentTitle && (
        <span className="max-w-[14rem] truncate rounded-full border border-border/70 bg-background/60 px-2 py-0.5 text-[11px] text-muted-foreground">
          {subagentTitle}
        </span>
      )}
      {canOpenSession && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={handleOpenSession}
          className="ml-auto h-7 shrink-0 gap-1 px-2 text-xs"
        >
          Open session
          <ArrowUpRight className="h-3.5 w-3.5" />
        </Button>
      )}
    </div>
  )

  return (
    <SessionPopupSurface
      open
      isMobile={isMobile}
      ariaLabel={title}
      title={
        <>
          <PopupKindIcon item={item} />
          <span className="truncate">{title}</span>
          {item.moreCount > 0 && (
            <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs font-normal text-muted-foreground">
              +{item.moreCount} more
            </span>
          )}
        </>
      }
      meta={meta}
      body={body}
      footer={footer}
      onDismiss={onDismiss}
      onOpenAutoFocus={onOpenAutoFocus}
    />
  )
}

function PopupKindIcon({ item }: { item: BackgroundPopupItem }) {
  if (item.kind === 'permission') {
    return (
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-warning">
        <ShieldAlert className="h-4 w-4" />
      </span>
    )
  }
  if (item.kind === 'form') {
    return (
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-primary">
        <MessageCircleQuestion className="h-4 w-4" />
      </span>
    )
  }
  if (item.error) {
    return (
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-destructive">
        <AlertCircle className="h-4 w-4" />
      </span>
    )
  }
  return (
    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-success">
      <CheckCircle2 className="h-4 w-4" />
    </span>
  )
}

function appendTranscribed(previous: string, text: string): string {
  return previous.trim() ? `${previous.trim()} ${text}` : text
}

function lastAssistantMessageText(messages: readonly SessionMessageInfo[]): string | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message.type !== 'assistant') continue
    const text = assistantText(message.content, { stripThink: true })
    if (text.trim() !== '') return text
  }
  return null
}
