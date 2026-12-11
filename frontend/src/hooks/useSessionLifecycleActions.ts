import type { SessionInfo } from '@opencode-manager/shared/opencode'
import { isLocalOpenCodeServer } from '@/contexts/opencode-server-context'
import { buildPinnedSessionKeys, buildSessionKey } from '@/lib/sessionKey'
import { copyTextToClipboard } from '@/lib/clipboard'
import { showToast } from '@/lib/toast'
import { attentionKey, isSessionUnread, useSessionAttentionStore } from '@/stores/sessionAttentionStore'
import { useDeleteSession, useSetSessionArchived } from './useOpenCode'
import { useSessionPins, useToggleSessionPin } from './useSessionPins'

export function useSessionLifecycleActions(session: SessionInfo | undefined, serverId: string) {
  const { data: pins } = useSessionPins()
  const togglePinMutation = useToggleSessionPin()
  const archiveMutation = useSetSessionArchived(serverId)
  const deleteMutation = useDeleteSession(session?.location.directory, serverId)
  const key = session ? attentionKey(serverId, session.id) : null
  const record = useSessionAttentionStore((state) => (key ? state.records[key] : undefined))
  const baseline = useSessionAttentionStore((state) => state.baselines[serverId])
  const setUnread = useSessionAttentionStore((state) => state.setUnread)
  const setMuted = useSessionAttentionStore((state) => state.setMuted)
  const setHidden = useSessionAttentionStore((state) => state.setHidden)

  const directory = session?.location.directory
  const pinnedKeys = buildPinnedSessionKeys(pins ?? [])
  const isPinned = session && directory
    ? pinnedKeys.has(buildSessionKey(directory, session.id))
    : false
  const canPin = Boolean(session) && isLocalOpenCodeServer(serverId) && !session?.parentID
  const isUnread = session
    ? isSessionUnread({
        record,
        baseline,
        activityAt: session.time.idle ?? session.time.updated,
      })
    : false
  const isMuted = record?.muted ?? false
  const isHidden = record?.hidden ?? false
  const isArchived = Boolean(session?.time.archived)

  const togglePin = () => {
    if (!session || !directory || !canPin) return
    togglePinMutation.mutate({ sessionId: session.id, directory, pinned: !isPinned })
  }

  const toggleUnread = () => {
    if (!session) return
    setUnread(serverId, session.id, isMuted ? record?.manualUnread !== true : !isUnread)
  }

  const toggleMuted = () => {
    if (!session) return
    setMuted(serverId, session.id, !isMuted)
  }

  const toggleHidden = () => {
    if (!session) return
    setHidden(serverId, session.id, !isHidden)
  }

  const toggleArchived = async () => {
    if (!session) return
    await archiveMutation.mutateAsync({
      sessionID: session.id,
      archived: !isArchived,
      directory: session.location.directory,
    })
  }

  const copyId = async () => {
    if (!session) return
    const copied = await copyTextToClipboard(session.id)
    if (copied) {
      showToast.success('Session ID copied')
    } else {
      showToast.error('Failed to copy session ID')
    }
  }

  const remove = async () => {
    if (!session) return
    await deleteMutation.mutateAsync({ id: session.id, directory: session.location.directory })
  }

  return {
    canPin,
    isPinned,
    togglePin,
    isUnread,
    toggleUnread,
    isMuted,
    toggleMuted,
    isHidden,
    toggleHidden,
    isArchived,
    toggleArchived,
    copyId,
    remove,
  }
}
