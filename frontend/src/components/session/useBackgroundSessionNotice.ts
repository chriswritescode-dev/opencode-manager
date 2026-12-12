import { useCallback, useEffect, useRef, useState } from 'react'
import { useForms, usePermissions } from '@/contexts/event-context'
import { useSessionAttentionStore } from '@/stores/sessionAttentionStore'
import { useSessionStatus } from '@/stores/sessionStatusStore'
import type { DrawerTriggerNotice } from '@/components/navigation/DrawerTriggerButton'

const DONE_NOTICE_DURATION_MS = 4000
const NEEDS_INPUT_NOTICE_DURATION_MS = 6000

export function useBackgroundSessionNotice(currentSessionId: string | undefined): DrawerTriggerNotice | null {
  const statuses = useSessionStatus((state) => state.statuses)
  const liveSessions = useSessionAttentionStore((state) => state.live.sessions)
  const { pendingSessionIDs: pendingPermissionSessionIDs } = usePermissions()
  const { pendingSessionIDs: pendingFormSessionIDs } = useForms()
  const [notice, setNotice] = useState<DrawerTriggerNotice | null>(null)
  const previousBusyRef = useRef<Set<string>>(new Set())
  const previousPendingRef = useRef<Set<string> | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const showNotice = useCallback((next: DrawerTriggerNotice, durationMs: number) => {
    if (timerRef.current !== null) clearTimeout(timerRef.current)
    setNotice(next)
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      setNotice(null)
    }, durationMs)
  }, [])

  useEffect(() => () => {
    if (timerRef.current !== null) clearTimeout(timerRef.current)
  }, [])

  useEffect(() => {
    const busy = new Set<string>()
    for (const [sessionId, status] of statuses) {
      if (status.type !== 'idle') busy.add(sessionId)
    }
    const finishedSessionId = [...previousBusyRef.current].find(
      (sessionId) => !busy.has(sessionId) && sessionId !== currentSessionId && liveSessions[sessionId],
    )
    previousBusyRef.current = busy
    if (!finishedSessionId) return
    const session = liveSessions[finishedSessionId]
    if (!session) return
    showNotice({ kind: 'done', title: session.title, path: session.path }, DONE_NOTICE_DURATION_MS)
  }, [statuses, currentSessionId, liveSessions, showNotice])

  useEffect(() => {
    const pending = new Set<string>([...pendingPermissionSessionIDs, ...pendingFormSessionIDs])
    const previousPending = previousPendingRef.current
    previousPendingRef.current = pending
    if (previousPending === null) return
    const pendingSessionId = [...pending].find(
      (sessionId) => !previousPending.has(sessionId) && sessionId !== currentSessionId && liveSessions[sessionId],
    )
    if (!pendingSessionId) return
    const session = liveSessions[pendingSessionId]
    if (!session) return
    showNotice({ kind: 'needs-input', title: session.title, path: session.path }, NEEDS_INPUT_NOTICE_DURATION_MS)
  }, [pendingPermissionSessionIDs, pendingFormSessionIDs, currentSessionId, liveSessions, showNotice])

  return notice
}
