import type { SessionInfo } from '@opencode-manager/shared/opencode'
import type { Repo as SharedRepo, WorktreeSetupResult } from '@opencode-manager/shared/types'

export interface Repo extends SharedRepo {
  currentBranch?: string
  worktreeSetup?: WorktreeSetupResult
}

export type Session = SessionInfo

export interface FileAttachmentInfo {
  path: string
  name: string
  mime?: string
}

export interface ImageAttachment {
  id: string
  filename: string
  mime: string
  dataUrl: string
}
