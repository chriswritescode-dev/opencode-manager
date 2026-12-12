import type { SessionMessageInfo } from '@opencode-manager/shared/opencode'

export function applyRevertBoundary(
  messages: SessionMessageInfo[],
  revertMessageID: string | undefined,
): SessionMessageInfo[] {
  if (!revertMessageID) return messages
  const revertIndex = messages.findIndex((message) => message.id === revertMessageID)
  if (revertIndex < 0) return messages
  return messages.slice(0, revertIndex)
}
