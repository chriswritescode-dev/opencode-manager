import { describe, expect, it } from 'vitest'
import type { SessionMessageAssistant, SessionMessageAssistantTool } from '@opencode-manager/shared/opencode'
import { explorationFailureCount, explorationLabel, groupExplorationParts } from './explorationGroups'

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

describe('groupExplorationParts', () => {
  it('collapses consecutive exploration tools and breaks runs on visible non-exploration parts', () => {
    const items = groupExplorationParts(
      [tool('a', 'read'), tool('b', 'grep'), text('found it'), tool('c', 'read'), tool('d', 'shell'), tool('e', 'glob')],
      false,
    )
    expect(items.map((item) => (item.type === 'exploration' ? item.parts.map((part) => part.id) : item.part.type))).toEqual([
      ['a', 'b'],
      'text',
      ['c'],
      'tool',
      ['e'],
    ])
  })

  it('does not let hidden reasoning or blank text split a run', () => {
    const items = groupExplorationParts([tool('a', 'read'), reasoning('thinking'), text('  '), tool('b', 'read')], false)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ type: 'exploration' })
  })

  it('lets visible reasoning split a run', () => {
    expect(groupExplorationParts([tool('a', 'read'), reasoning('thinking'), tool('b', 'read')], true)).toHaveLength(3)
  })

  it('keeps a read that returned an image out of the run so it renders inline', () => {
    const items = groupExplorationParts(
      [tool('a', 'read'), imageReadTool('b'), tool('c', 'read')],
      false,
    )
    expect(items.map((item) => (item.type === 'exploration' ? item.parts.map((part) => part.id) : item.part.type))).toEqual([
      ['a'],
      'tool',
      ['c'],
    ])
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
