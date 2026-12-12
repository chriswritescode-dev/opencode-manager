import { describe, it, expect, beforeEach } from 'vitest'
import { readStoredValue, removeStoredValue } from '@/lib/persistentStorage'
import {
  COMPOSER_DRAFTS_STORAGE_KEY,
  parseDrafts,
  serializeDrafts,
  useComposerDraftStore,
  type ComposerDraft,
} from './composerDraftStore'

const createDraft = (prompt: string): ComposerDraft => ({
  prompt,
  isBashMode: false,
  attachedFiles: new Map(),
  imageAttachments: [],
  pastedTexts: [],
})

describe('useComposerDraftStore', () => {
  beforeEach(() => {
    removeStoredValue(COMPOSER_DRAFTS_STORAGE_KEY)
    useComposerDraftStore.setState({ drafts: {}, incoming: {} })
  })

  it('clears the stored draft when it still holds the submitted content', () => {
    const submitted = createDraft('sent message')
    useComposerDraftStore.getState().saveDraft('session-1', submitted)

    useComposerDraftStore.getState().clearDraftIfUnchanged('session-1', submitted)

    expect(useComposerDraftStore.getState().drafts['session-1']).toBeUndefined()
  })

  it('keeps text typed after the submit', () => {
    const submitted = createDraft('sent message')
    useComposerDraftStore.getState().saveDraft('session-1', submitted)
    const edited = createDraft('sent message and more')
    useComposerDraftStore.getState().saveDraft('session-1', edited)

    useComposerDraftStore.getState().clearDraftIfUnchanged('session-1', submitted)

    expect(useComposerDraftStore.getState().getDraft('session-1')).toBe(edited)
  })

  it('keeps attachments replaced after the submit', () => {
    const submitted = createDraft('sent message')
    useComposerDraftStore.getState().saveDraft('session-1', submitted)
    const edited = { ...submitted, attachedFiles: new Map([['file', { path: '/tmp/file', name: 'file' }]]) }
    useComposerDraftStore.getState().saveDraft('session-1', edited)

    useComposerDraftStore.getState().clearDraftIfUnchanged('session-1', submitted)

    expect(useComposerDraftStore.getState().getDraft('session-1')).toBe(edited)
  })

  it('keeps the draft of another session', () => {
    const submitted = createDraft('sent from session 1')
    const other = createDraft('draft for session 2')
    useComposerDraftStore.getState().saveDraft('session-1', submitted)
    useComposerDraftStore.getState().saveDraft('session-2', other)

    useComposerDraftStore.getState().clearDraftIfUnchanged('session-1', submitted)

    expect(useComposerDraftStore.getState().getDraft('session-2')).toBe(other)
  })

  it('keeps the submitted attachments when asked to', () => {
    const submitted: ComposerDraft = {
      prompt: '!ls',
      isBashMode: true,
      attachedFiles: new Map([['file', { path: '/tmp/file', name: 'file' }]]),
      imageAttachments: [],
      pastedTexts: [],
    }
    useComposerDraftStore.getState().saveDraft('session-1', submitted)

    useComposerDraftStore.getState().clearDraftIfUnchanged('session-1', submitted, { keepAttachments: true })

    const draft = useComposerDraftStore.getState().getDraft('session-1')
    expect(draft.prompt).toBe('')
    expect(draft.isBashMode).toBe(false)
    expect(draft.attachedFiles).toBe(submitted.attachedFiles)
  })

  it('hands an enqueued attachment to the composer once', () => {
    const attachment = { id: 'image-1', filename: 'annotated-image.png', mime: 'image/png', dataUrl: 'data:image/png;base64,AAAA' }
    useComposerDraftStore.getState().enqueueAttachment('session-1', attachment)

    expect(useComposerDraftStore.getState().incoming['session-1']).toEqual([attachment])
    expect(useComposerDraftStore.getState().takeIncoming('session-1')).toEqual([attachment])
    expect(useComposerDraftStore.getState().incoming['session-1']).toBeUndefined()
    expect(useComposerDraftStore.getState().takeIncoming('session-1')).toEqual([])
  })

  it('returns no attachments when none were enqueued', () => {
    expect(useComposerDraftStore.getState().takeIncoming('session-2')).toEqual([])
  })
})

describe('composer draft persistence', () => {
  beforeEach(() => {
    removeStoredValue(COMPOSER_DRAFTS_STORAGE_KEY)
    useComposerDraftStore.setState({ drafts: {}, incoming: {} })
  })

  it('round-trips drafts through the storage codec', () => {
    const drafts = {
      'session-1': {
        prompt: 'first draft',
        isBashMode: true,
        attachedFiles: new Map([
          ['doc', { path: '/tmp/doc.pdf', name: 'doc.pdf', mime: 'application/pdf' }],
          ['img', { path: '/tmp/img.png', name: 'img.png' }],
        ]),
        imageAttachments: [],
        pastedTexts: ['line one\nline two', 'another paste'],
      },
      'session-2': createDraft('second draft'),
    } satisfies Record<string, ComposerDraft>

    const parsed = parseDrafts(serializeDrafts(drafts))

    expect(Object.keys(parsed)).toEqual(['session-1', 'session-2'])
    expect([...parsed['session-1'].attachedFiles.entries()]).toEqual([...drafts['session-1'].attachedFiles.entries()])
    expect(parsed['session-1']).toMatchObject({
      prompt: 'first draft',
      isBashMode: true,
      pastedTexts: ['line one\nline two', 'another paste'],
      imageAttachments: [],
    })
    expect(parsed['session-2']).toMatchObject({ prompt: 'second draft', isBashMode: false, pastedTexts: [] })
  })

  it('yields no drafts for malformed storage', () => {
    expect(parseDrafts('{not json')).toEqual({})
    expect(parseDrafts('"just a string"')).toEqual({})
    expect(parseDrafts(JSON.stringify({ 'session-1': { prompt: 1 } }))).toEqual({})
    expect(parseDrafts(null)).toEqual({})
  })

  it('never stores more than fifty drafts and drops the oldest saves', () => {
    for (let index = 0; index < 55; index += 1) {
      useComposerDraftStore.getState().saveDraft(`session-${index}`, createDraft(`draft ${index}`))
    }

    const drafts = useComposerDraftStore.getState().drafts
    expect(Object.keys(drafts)).toHaveLength(50)
    expect(drafts['session-0']).toBeUndefined()
    expect(drafts['session-4']).toBeUndefined()
    expect(drafts['session-5']).toBeDefined()
    expect(drafts['session-54']).toBeDefined()

    const stored = parseDrafts(readStoredValue(COMPOSER_DRAFTS_STORAGE_KEY))
    expect(Object.keys(stored)).toHaveLength(50)
    expect(stored['session-54'].prompt).toBe('draft 54')
  })

  it('writes draft text to storage and drops image data urls', () => {
    useComposerDraftStore.getState().saveDraft('session-1', {
      ...createDraft('persisted'),
      imageAttachments: [{ id: 'image-1', filename: 'pic.png', mime: 'image/png', dataUrl: 'data:image/png;base64,AAAA' }],
      pastedTexts: ['pasted'],
    })

    const stored = parseDrafts(readStoredValue(COMPOSER_DRAFTS_STORAGE_KEY))
    expect(stored['session-1']).toMatchObject({ prompt: 'persisted', pastedTexts: ['pasted'], imageAttachments: [] })
  })
})
