import type { useSessionLifecycleActions } from '@/hooks/useSessionLifecycleActions'

export interface SessionActions {
  rename: () => void
  autoRename: () => Promise<void>
  compact: () => void
  fork: () => void
  exportMarkdown: () => void
  exportJson: () => Promise<void>
  share: () => Promise<void>
  openMedia: () => void
  openInfo: () => void
  lifecycle: ReturnType<typeof useSessionLifecycleActions>
}
