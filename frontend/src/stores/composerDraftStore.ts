import { create } from 'zustand'
import { parseJsonText } from '@opencode-manager/shared/utils'
import { z } from 'zod'
import { readStoredValue, writeStoredValue } from '@/lib/persistentStorage'
import type { FileAttachmentInfo, ImageAttachment } from '@/api/types'

export const COMPOSER_DRAFTS_STORAGE_KEY = 'oc:composer-drafts:v1'
const MAX_STORED_DRAFTS = 50

export interface ComposerDraft {
  prompt: string
  isBashMode: boolean
  attachedFiles: Map<string, FileAttachmentInfo>
  imageAttachments: ImageAttachment[]
  pastedTexts: string[]
}

export interface ComposerDraftClearOptions {
  keepAttachments?: boolean
}

interface ComposerDraftStore {
  drafts: Record<string, ComposerDraft>
  incoming: Record<string, ImageAttachment[]>
  getDraft: (sessionID: string) => ComposerDraft
  saveDraft: (sessionID: string, draft: ComposerDraft) => void
  clearDraft: (sessionID: string) => void
  clearDraftIfUnchanged: (sessionID: string, submitted: ComposerDraft, options?: ComposerDraftClearOptions) => void
  enqueueAttachment: (sessionID: string, attachment: ImageAttachment) => void
  takeIncoming: (sessionID: string) => ImageAttachment[]
}

const storedFileAttachmentSchema = z.object({
  path: z.string(),
  name: z.string(),
  mime: z.string().optional(),
})

const storedComposerDraftSchema = z.object({
  prompt: z.string(),
  isBashMode: z.boolean(),
  attachedFiles: z.array(z.tuple([z.string(), storedFileAttachmentSchema])),
  pastedTexts: z.array(z.string()),
})

const storedDraftsSchema = z.record(z.string(), storedComposerDraftSchema)

const matchesSubmittedDraft = (draft: ComposerDraft, submitted: ComposerDraft): boolean =>
  draft.prompt === submitted.prompt &&
  draft.attachedFiles === submitted.attachedFiles &&
  draft.imageAttachments === submitted.imageAttachments &&
  draft.pastedTexts === submitted.pastedTexts

const createEmptyDraft = (): ComposerDraft => ({
  prompt: '',
  isBashMode: false,
  attachedFiles: new Map(),
  imageAttachments: [],
  pastedTexts: [],
})

export function serializeDrafts(drafts: Record<string, ComposerDraft>): string {
  const stored = Object.fromEntries(
    Object.entries(drafts).map(([sessionID, draft]) => [
      sessionID,
      {
        prompt: draft.prompt,
        isBashMode: draft.isBashMode,
        attachedFiles: [...draft.attachedFiles.entries()].map(([key, file]) => [key, { path: file.path, name: file.name, mime: file.mime }]),
        pastedTexts: draft.pastedTexts,
      },
    ]),
  )
  return JSON.stringify(stored)
}

export function parseDrafts(text: string | null | undefined): Record<string, ComposerDraft> {
  if (!text) return {}
  const outer = parseJsonText(text)
  const inner = z.string().safeParse(outer)
  const parsed = storedDraftsSchema.safeParse(inner.success ? parseJsonText(inner.data) : outer)
  if (!parsed.success) return {}
  return Object.fromEntries(
    Object.entries(parsed.data).map(([sessionID, draft]) => [
      sessionID,
      {
        prompt: draft.prompt,
        isBashMode: draft.isBashMode,
        attachedFiles: new Map(draft.attachedFiles),
        imageAttachments: [],
        pastedTexts: draft.pastedTexts,
      },
    ]),
  )
}

function capDrafts(drafts: Record<string, ComposerDraft>): Record<string, ComposerDraft> {
  const keys = Object.keys(drafts)
  if (keys.length <= MAX_STORED_DRAFTS) return drafts
  return Object.fromEntries(keys.slice(keys.length - MAX_STORED_DRAFTS).map((key) => [key, drafts[key]]))
}

function persist(drafts: Record<string, ComposerDraft>): void {
  writeStoredValue(COMPOSER_DRAFTS_STORAGE_KEY, serializeDrafts(drafts))
}

export const useComposerDraftStore = create<ComposerDraftStore>((set, get) => ({
  drafts: parseDrafts(readStoredValue(COMPOSER_DRAFTS_STORAGE_KEY)),
  incoming: {},
  getDraft: (sessionID) => get().drafts[sessionID] ?? createEmptyDraft(),
  saveDraft: (sessionID, draft) => {
    set((state) => {
      const drafts = { ...state.drafts }
      delete drafts[sessionID]
      const next = capDrafts({ ...drafts, [sessionID]: draft })
      persist(next)
      return { drafts: next }
    })
  },
  clearDraft: (sessionID) => {
    set((state) => {
      if (!(sessionID in state.drafts)) return state
      const drafts = { ...state.drafts }
      delete drafts[sessionID]
      persist(drafts)
      return { drafts }
    })
  },
  clearDraftIfUnchanged: (sessionID, submitted, options) => {
    set((state) => {
      const draft = state.drafts[sessionID]
      if (!draft || !matchesSubmittedDraft(draft, submitted)) return state
      if (options?.keepAttachments && (submitted.attachedFiles.size > 0 || submitted.imageAttachments.length > 0)) {
        const drafts = {
          ...state.drafts,
          [sessionID]: {
            prompt: '',
            isBashMode: false,
            attachedFiles: submitted.attachedFiles,
            imageAttachments: submitted.imageAttachments,
            pastedTexts: submitted.pastedTexts,
          },
        }
        persist(drafts)
        return { drafts }
      }
      const drafts = { ...state.drafts }
      delete drafts[sessionID]
      persist(drafts)
      return { drafts }
    })
  },
  enqueueAttachment: (sessionID, attachment) => {
    set((state) => ({
      incoming: {
        ...state.incoming,
        [sessionID]: [...(state.incoming[sessionID] ?? []), attachment],
      },
    }))
  },
  takeIncoming: (sessionID) => {
    const attachments = get().incoming[sessionID]
    if (!attachments || attachments.length === 0) return []
    set((state) => {
      const incoming = { ...state.incoming }
      delete incoming[sessionID]
      return { incoming }
    })
    return attachments
  },
}))
