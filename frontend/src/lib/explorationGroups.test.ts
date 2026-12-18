import { describe, expect, it } from 'vitest'
import type { SessionMessageAssistant, SessionMessageAssistantTool } from '@opencode-manager/shared/opencode'
import {
  buildTranscriptLayouts,
  explorationFailureCount,
  explorationLabel,
  type AssistantLayout,
  type TranscriptItem,
  type TranscriptLayoutOptions,
} from './explorationGroups'

const tool = (id: string, name: string, status: 'completed' | 'running' = 'completed'): SessionMessageAssistantTool =>
  status === 'completed'
    ? { type: 'tool', id, name, state: { status, input: {}, content: [], metadata: {} }, time: { created: 0, ran: 0, completed: 1 } }
    : { type: 'tool', id, name, state: { status, input: {} }, time: { created: 0, ran: 0 } }

const failedTool = (id: string, name: string): SessionMessageAssistantTool => ({
  type: 'tool',
  id,
  name,
  state: { status: 'error', input: {}, error: { type: 'tool.failed', message: 'File not found' }, metadata: {} },
  time: { created: 0, ran: 1, completed: 2 },
})

const text = (value: string): SessionMessageAssistant['content'][number] => ({ type: 'text', text: value })
const reasoning = (value: string): SessionMessageAssistant['content'][number] => ({ type: 'reasoning', text: value })

const imageReadTool = (id: string): SessionMessageAssistantTool => ({
  type: 'tool',
  id,
  name: 'read',
  state: {
    status: 'completed',
    input: { path: '/repo/shot.png' },
    content: [{ type: 'file', uri: 'data:image/png;base64,aGVsbG8=', mime: 'image/png', name: 'shot.png' }],
    metadata: {},
  },
  time: { created: 0, ran: 0, completed: 1 },
})

const assistant = (
  content: SessionMessageAssistant['content'],
  overrides: Partial<SessionMessageAssistant> = {},
): SessionMessageAssistant => ({
  id: 'msg_1',
  type: 'assistant',
  agent: 'build',
  model: { providerID: 'provider', id: 'model' },
  content,
  time: { created: 0, completed: 1 },
  ...overrides,
})

const mediumOptions: TranscriptLayoutOptions = {
  verbosity: 'medium',
  grouping: true,
  showReasoning: false,
  simpleChatMode: false,
  sessionBusy: false,
}

function layoutFor(
  content: SessionMessageAssistant['content'],
  options: Partial<TranscriptLayoutOptions> = {},
): AssistantLayout {
  const message = assistant(content)
  const layout = buildTranscriptLayouts([message], { ...mediumOptions, ...options }).get(message.id)
  if (!layout) throw new Error('expected a layout')
  return layout
}

function summarize(items: TranscriptItem[]) {
  return items.map((item) => {
    if (item.type === 'exploration') return item.members.map((member) => member.part.id)
    if (item.type === 'part' && item.part.type === 'tool') return `part:${item.part.name}`
    return item.type === 'part' ? item.part.type : item.type
  })
}

describe('buildTranscriptLayouts exploration grouping', () => {
  it('collapses consecutive exploration tools and breaks runs on visible non-exploration parts', () => {
    const items = layoutFor([
      tool('a', 'read'),
      tool('b', 'grep'),
      text('found it'),
      tool('c', 'read'),
      tool('d', 'shell'),
      tool('e', 'glob'),
    ]).items
    expect(summarize(items)).toEqual([
      ['a', 'b'],
      'text',
      ['c'],
      'part:shell',
      ['e'],
    ])
  })

  it('does not let hidden reasoning or blank text split a run', () => {
    const items = layoutFor([tool('a', 'read'), reasoning('thinking'), text('  '), tool('b', 'read')]).items
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ type: 'exploration' })
  })

  it('lets visible reasoning split a run', () => {
    expect(layoutFor([tool('a', 'read'), reasoning('thinking'), tool('b', 'read')], { showReasoning: true }).items).toHaveLength(3)
  })

  it('keeps a read that returned an image out of the run so it renders inline', () => {
    const items = layoutFor([tool('a', 'read'), imageReadTool('b'), tool('c', 'read')]).items
    expect(summarize(items)).toEqual([['a'], 'part:read', ['c']])
  })

  it('yields only part items when grouping is disabled', () => {
    const layout = layoutFor([tool('a', 'read'), tool('b', 'read')], { grouping: false })
    expect(layout.items.every((item) => item.type === 'part')).toBe(true)
    expect(layout.items).toHaveLength(2)
    expect(layout.fileChanges).toBe(true)
    expect(layout.footer).toBe(true)
  })
})

describe('buildTranscriptLayouts reuse', () => {
  it('returns the identical layout object when the message and flags are unchanged', () => {
    const message = assistant([tool('a', 'read'), tool('b', 'read')])
    const first = buildTranscriptLayouts([message], mediumOptions)
    const second = buildTranscriptLayouts([message], mediumOptions, first)
    expect(second.get(message.id)).toBe(first.get(message.id))
  })

  it('builds a new layout when the message object changes', () => {
    const firstMessage = assistant([tool('a', 'read')])
    const first = buildTranscriptLayouts([firstMessage], mediumOptions)
    const secondMessage = assistant([tool('a', 'read')])
    const second = buildTranscriptLayouts([secondMessage], mediumOptions, first)
    expect(second.get(secondMessage.id)).not.toBe(first.get(firstMessage.id))
  })

  it('builds a new layout when grouping changes', () => {
    const message = assistant([tool('a', 'read'), tool('b', 'read')])
    const first = buildTranscriptLayouts([message], mediumOptions)
    const second = buildTranscriptLayouts([message], { ...mediumOptions, grouping: false }, first)
    expect(second.get(message.id)).not.toBe(first.get(message.id))
    expect(second.get(message.id)?.items.every((item) => item.type === 'part')).toBe(true)
  })
})

describe('explorationLabel', () => {
  it('counts tools with TUI nouns and pluralization', () => {
    expect(explorationLabel([tool('a', 'read'), tool('b', 'read'), tool('c', 'grep'), tool('d', 'glob'), tool('e', 'webfetch')]))
      .toBe('Explored: 2 reads, 2 searches, 1 fetch')
  })

  it('reports in-progress groups as exploring', () => {
    expect(explorationLabel([tool('a', 'read'), tool('b', 'read', 'running')])).toBe('Exploring: 2 reads')
  })

  it('surfaces failed members in the summary', () => {
    expect(explorationLabel([tool('a', 'read'), failedTool('b', 'read')])).toBe('Explored: 2 reads, 1 failed')
  })

  it('counts every failed member', () => {
    expect(explorationLabel([failedTool('a', 'read'), failedTool('b', 'grep'), tool('c', 'glob')]))
      .toBe('Explored: 1 read, 2 searches, 2 failed')
  })

  it('does not report failures for a group without errors', () => {
    expect(explorationLabel([tool('a', 'read')])).toBe('Explored: 1 read')
  })
})

describe('explorationFailureCount', () => {
  it('counts only errored members', () => {
    expect(explorationFailureCount([tool('a', 'read'), failedTool('b', 'read'), failedTool('c', 'glob')])).toBe(2)
    expect(explorationFailureCount([tool('a', 'read')])).toBe(0)
  })
})
