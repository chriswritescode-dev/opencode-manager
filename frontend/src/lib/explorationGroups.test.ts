import { describe, expect, it } from 'vitest'
import type { SessionMessageAssistant, SessionMessageAssistantTool, SessionMessageInfo } from '@opencode-manager/shared/opencode'
import { MANAGER_TOOL_NAME, MANAGER_TOOL_SHOW_ARTIFACT_ACTION } from '@opencode-manager/shared/schemas'
import { hasToolRenderableImages } from '@/components/message/ToolContentFiles'
import { readShowArtifactCall } from '@/lib/artifactTool'
import {
  activityFailureCount,
  activityLabel,
  buildTranscriptLayouts,
  explorationFailureCount,
  explorationLabel,
  isStandaloneSubAgentMessage,
  type ActivityMember,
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

const lowOptions: TranscriptLayoutOptions = {
  ...mediumOptions,
  verbosity: 'low',
}

const subagentTool = (id: string): SessionMessageAssistantTool => ({
  type: 'tool',
  id,
  name: 'subagent',
  state: { status: 'completed', input: { description: 'Explore' }, content: [{ type: 'text', text: 'done' }], metadata: {} },
  time: { created: 0, ran: 1, completed: 2 },
})

const questionTool = (id: string): SessionMessageAssistantTool => ({
  type: 'tool',
  id,
  name: 'question',
  state: { status: 'completed', input: {}, content: [], metadata: {} },
  time: { created: 0, ran: 1, completed: 2 },
})

const artifactTool = (id: string): SessionMessageAssistantTool => ({
  type: 'tool',
  id,
  name: MANAGER_TOOL_NAME,
  state: {
    status: 'completed',
    input: {
      action: MANAGER_TOOL_SHOW_ARTIFACT_ACTION,
      params: { title: 'Report', path: 'report.html' },
    },
    content: [],
    metadata: {},
  },
  time: { created: 0, ran: 1, completed: 2 },
})

const streamingTool = (id: string, name: string): SessionMessageAssistantTool => ({
  type: 'tool',
  id,
  name,
  state: { status: 'streaming', input: '' },
  time: { created: 0 },
})

const userMessage = (id = 'user_1'): SessionMessageInfo => ({
  id,
  type: 'user',
  text: 'hello',
  time: { created: 0 },
})

function requireLayout(layouts: ReadonlyMap<string, AssistantLayout>, id: string): AssistantLayout {
  const layout = layouts.get(id)
  if (!layout) throw new Error(`expected a layout for ${id}`)
  return layout
}

function requireActivity(layout: AssistantLayout, index = 0): Extract<TranscriptItem, { type: 'activity' }> {
  const activity = layout.items.filter((item) => item.type === 'activity')[index]
  if (!activity || activity.type !== 'activity') throw new Error('expected an activity item')
  return activity
}

function memberIds(members: ActivityMember[]): string[] {
  return members.map((member) =>
    member.type === 'files' ? `files:${member.messageID}` : member.type === 'reasoning' ? 'reasoning' : member.part.id,
  )
}

const lowCases: Array<{
  name: string
  messages: SessionMessageInfo[]
  options?: Partial<TranscriptLayoutOptions>
  check: (layouts: Map<string, AssistantLayout>) => void
}> = [
  {
    name: 'groups activity parts across tool-calls steps and closes on visible text',
    messages: [
      assistant([text('Looking'), tool('r1', 'read')], { id: 'm1', finish: 'tool-calls' }),
      assistant([tool('sh1', 'shell'), tool('e1', 'edit')], { id: 'm2', finish: 'tool-calls' }),
      assistant([text('Done')], { id: 'm3', finish: 'stop' }),
    ],
    check: (layouts) => {
      const first = requireLayout(layouts, 'm1')
      expect(first.items.map((item) => item.type)).toEqual(['part', 'activity'])
      expect(memberIds(requireActivity(first).members)).toEqual(['r1', 'sh1', 'e1'])
      expect(first.footer).toBe(false)
      expect(first.fileChanges).toBe(true)
      expect(first.sources.map((message) => message.id)).toEqual(['m1', 'm2'])
      const second = requireLayout(layouts, 'm2')
      expect(second.items).toEqual([])
      expect(second.footer).toBe(false)
      expect(requireLayout(layouts, 'm3').items.map((item) => item.type)).toEqual(['part'])
      expect(requireLayout(layouts, 'm3').footer).toBe(true)
    },
  },
  {
    name: 'breaks a run on visible text within one message',
    messages: [
      assistant([tool('r1', 'read'), text('break'), tool('r2', 'read')], { id: 'm1', finish: 'tool-calls' }),
    ],
    check: (layouts) => {
      const layout = requireLayout(layouts, 'm1')
      expect(layout.items.map((item) => item.type)).toEqual(['activity', 'part', 'activity'])
      expect(memberIds(requireActivity(layout, 0).members)).toEqual(['r1'])
      expect(memberIds(requireActivity(layout, 1).members)).toEqual(['r2'])
    },
  },
  {
    name: 'skips blank text and hidden reasoning',
    messages: [
      assistant([text('   '), reasoning('hidden thought'), tool('r1', 'read')], { id: 'm1', finish: 'tool-calls' }),
    ],
    options: { showReasoning: false },
    check: (layouts) => {
      const layout = requireLayout(layouts, 'm1')
      expect(layout.items.map((item) => item.type)).toEqual(['activity'])
      expect(memberIds(requireActivity(layout).members)).toEqual(['r1'])
    },
  },
  {
    name: 'skips blank reasoning when reasoning is shown',
    messages: [
      assistant([reasoning('  '), tool('r1', 'read')], { id: 'm1', finish: 'tool-calls' }),
    ],
    options: { showReasoning: true },
    check: (layouts) => {
      const layout = requireLayout(layouts, 'm1')
      expect(layout.items.map((item) => item.type)).toEqual(['activity'])
      expect(memberIds(requireActivity(layout).members)).toEqual(['r1'])
    },
  },
  {
    name: 'closes a run on a non-assistant message',
    messages: [
      assistant([tool('r1', 'read')], { id: 'm1', finish: 'tool-calls' }),
      userMessage(),
      assistant([tool('r2', 'read')], { id: 'm2', finish: 'tool-calls' }),
    ],
    check: (layouts) => {
      expect(memberIds(requireActivity(requireLayout(layouts, 'm1')).members)).toEqual(['r1'])
      expect(memberIds(requireActivity(requireLayout(layouts, 'm2')).members)).toEqual(['r2'])
      expect(requireLayout(layouts, 'm1').sources.map((message) => message.id)).toEqual(['m1'])
    },
  },
  {
    name: 'closes a run on a standalone subagent message and keeps its parts with a footer',
    messages: [
      assistant([tool('r1', 'read')], { id: 'm1', finish: 'tool-calls' }),
      assistant([subagentTool('s1')], { id: 'm2', finish: 'stop' }),
      assistant([tool('r2', 'read')], { id: 'm3', finish: 'tool-calls' }),
    ],
    check: (layouts) => {
      expect(memberIds(requireActivity(requireLayout(layouts, 'm1')).members)).toEqual(['r1'])
      const standalone = requireLayout(layouts, 'm2')
      expect(standalone.items).toHaveLength(1)
      expect(standalone.items[0]).toMatchObject({ type: 'part', messageID: 'm2', part: { id: 's1' } })
      expect(standalone.footer).toBe(true)
      expect(standalone.fileChanges).toBe(true)
      expect(memberIds(requireActivity(requireLayout(layouts, 'm3')).members)).toEqual(['r2'])
    },
  },
  {
    name: 'keeps a question tool visible and splits the run',
    messages: [
      assistant([tool('r1', 'read'), questionTool('q1'), tool('r2', 'read')], { id: 'm1', finish: 'tool-calls' }),
    ],
    check: (layouts) => {
      const layout = requireLayout(layouts, 'm1')
      expect(layout.items.map((item) => item.type)).toEqual(['activity', 'part', 'activity'])
      expect(layout.items[1]).toMatchObject({ type: 'part', part: { id: 'q1' } })
      expect(memberIds(requireActivity(layout, 0).members)).toEqual(['r1'])
      expect(memberIds(requireActivity(layout, 1).members)).toEqual(['r2'])
    },
  },
  {
    name: 'keeps a read with renderable images visible and splits the run',
    messages: [
      assistant([tool('r1', 'read'), imageReadTool('r2'), tool('r3', 'read')], { id: 'm1', finish: 'tool-calls' }),
    ],
    check: (layouts) => {
      const layout = requireLayout(layouts, 'm1')
      expect(layout.items.map((item) => item.type)).toEqual(['activity', 'part', 'activity'])
      expect(layout.items[1]).toMatchObject({ type: 'part', part: { id: 'r2' } })
      expect(memberIds(requireActivity(layout, 0).members)).toEqual(['r1'])
      expect(memberIds(requireActivity(layout, 1).members)).toEqual(['r3'])
    },
  },
  {
    name: 'keeps an artifact call visible and splits the run',
    messages: [
      assistant([tool('r1', 'read'), artifactTool('a1'), tool('r2', 'read')], { id: 'm1', finish: 'tool-calls' }),
    ],
    check: (layouts) => {
      const layout = requireLayout(layouts, 'm1')
      expect(layout.items.map((item) => item.type)).toEqual(['activity', 'part', 'activity'])
      expect(layout.items[1]).toMatchObject({ type: 'part', part: { id: 'a1' } })
      expect(memberIds(requireActivity(layout, 0).members)).toEqual(['r1'])
      expect(memberIds(requireActivity(layout, 1).members)).toEqual(['r2'])
    },
  },
  {
    name: 'joins visible reasoning into the activity across steps',
    messages: [
      assistant([reasoning('plan'), tool('r1', 'read')], { id: 'm1', finish: 'tool-calls' }),
      assistant([reasoning('more'), tool('e1', 'edit')], { id: 'm2', finish: 'tool-calls' }),
    ],
    options: { showReasoning: true },
    check: (layouts) => {
      const layout = requireLayout(layouts, 'm1')
      expect(layout.items.map((item) => item.type)).toEqual(['activity'])
      expect(memberIds(requireActivity(layout).members)).toEqual(['reasoning', 'r1', 'reasoning', 'e1'])
      expect(layout.sources.map((message) => message.id)).toEqual(['m1', 'm2'])
    },
  },
  {
    name: 'moves snapshot file changes into the open activity',
    messages: [
      assistant([tool('r1', 'read')], {
        id: 'm1',
        finish: 'tool-calls',
        snapshot: { files: ['/repo/a.ts'], end: 'snap1' },
      }),
    ],
    check: (layouts) => {
      const layout = requireLayout(layouts, 'm1')
      expect(layout.footer).toBe(true)
      expect(layout.fileChanges).toBe(false)
      expect(requireActivity(layout).members).toEqual([
        { type: 'tool', messageID: 'm1', part: tool('r1', 'read') },
        { type: 'files', messageID: 'm1', files: ['/repo/a.ts'], snapshot: 'snap1' },
      ])
    },
  },
  {
    name: 'moves file changes from an absorbed step into the owner activity',
    messages: [
      assistant([tool('r1', 'read')], { id: 'm1', finish: 'tool-calls' }),
      assistant([tool('sh1', 'shell')], {
        id: 'm2',
        finish: 'tool-calls',
        snapshot: { files: ['/repo/b.ts'], end: 'snap2' },
      }),
    ],
    check: (layouts) => {
      const owner = requireLayout(layouts, 'm1')
      expect(memberIds(requireActivity(owner).members)).toEqual(['r1', 'sh1', 'files:m2'])
      expect(requireActivity(owner).members.at(-1)).toEqual({
        type: 'files',
        messageID: 'm2',
        files: ['/repo/b.ts'],
        snapshot: 'snap2',
      })
      expect(owner.sources.map((message) => message.id)).toEqual(['m1', 'm2'])
      expect(owner.footer).toBe(true)
      const absorbed = requireLayout(layouts, 'm2')
      expect(absorbed.items).toEqual([])
      expect(absorbed.footer).toBe(false)
      expect(absorbed.fileChanges).toBe(false)
    },
  },
  {
    name: 'keeps file changes inline when no activity is open',
    messages: [
      assistant([text('hello')], {
        id: 'm1',
        finish: 'tool-calls',
        snapshot: { files: ['/repo/a.ts'], end: 'snap1' },
      }),
    ],
    check: (layouts) => {
      const layout = requireLayout(layouts, 'm1')
      expect(layout.footer).toBe(true)
      expect(layout.fileChanges).toBe(true)
      expect(layout.items.map((item) => item.type)).toEqual(['part'])
    },
  },
  {
    name: 'keeps file changes inline when the tool-calls snapshot has no files',
    messages: [
      assistant([tool('r1', 'read')], {
        id: 'm1',
        finish: 'tool-calls',
        snapshot: { files: [], end: 'snap1' },
      }),
    ],
    check: (layouts) => {
      const layout = requireLayout(layouts, 'm1')
      expect(layout.footer).toBe(true)
      expect(layout.fileChanges).toBe(true)
      expect(memberIds(requireActivity(layout).members)).toEqual(['r1'])
    },
  },
  {
    name: 'keeps a live step open with a footer across the next tool-calls step',
    messages: [
      assistant([tool('r1', 'read')], { id: 'm1', finish: undefined, time: { created: 0 } }),
      assistant([tool('sh1', 'shell')], { id: 'm2', finish: 'tool-calls' }),
    ],
    check: (layouts) => {
      const first = requireLayout(layouts, 'm1')
      expect(first.footer).toBe(true)
      expect(first.fileChanges).toBe(true)
      expect(memberIds(requireActivity(first).members)).toEqual(['r1', 'sh1'])
      expect(requireLayout(layouts, 'm2').items).toEqual([])
      expect(requireLayout(layouts, 'm2').footer).toBe(false)
    },
  },
  {
    name: 'closes the run and keeps the footer on an error step',
    messages: [
      assistant([tool('r1', 'read')], { id: 'm1', finish: 'tool-calls' }),
      assistant([], {
        id: 'm2',
        finish: 'stop',
        error: { type: 'provider.auth', message: 'invalid key' },
      }),
      assistant([tool('r2', 'read')], { id: 'm3', finish: 'tool-calls' }),
    ],
    check: (layouts) => {
      expect(memberIds(requireActivity(requireLayout(layouts, 'm1')).members)).toEqual(['r1'])
      const errored = requireLayout(layouts, 'm2')
      expect(errored.footer).toBe(true)
      expect(errored.fileChanges).toBe(true)
      expect(memberIds(requireActivity(requireLayout(layouts, 'm3')).members)).toEqual(['r2'])
    },
  },
  {
    name: 'closes the run and keeps the footer on a retry step even with finish tool-calls',
    messages: [
      assistant([tool('r1', 'read')], { id: 'm1', finish: 'tool-calls' }),
      assistant([], {
        id: 'm2',
        finish: 'tool-calls',
        snapshot: { files: ['/repo/a.ts'], end: 'snap1' },
        retry: { attempt: 1, at: 1, error: { type: 'provider.rate-limit', message: 'slow down' } },
      }),
      assistant([tool('r2', 'read')], { id: 'm3', finish: 'tool-calls' }),
    ],
    check: (layouts) => {
      expect(memberIds(requireActivity(requireLayout(layouts, 'm1')).members)).toEqual(['r1'])
      const retried = requireLayout(layouts, 'm2')
      expect(retried.footer).toBe(true)
      expect(retried.fileChanges).toBe(true)
      expect(memberIds(requireActivity(requireLayout(layouts, 'm3')).members)).toEqual(['r2'])
    },
  },
  {
    name: 'closes the run on any other finish reason',
    messages: [
      assistant([tool('r1', 'read')], { id: 'm1', finish: 'stop' }),
      assistant([tool('r2', 'read')], { id: 'm2', finish: 'length' }),
    ],
    check: (layouts) => {
      const first = requireLayout(layouts, 'm1')
      expect(first.footer).toBe(true)
      expect(first.fileChanges).toBe(true)
      expect(memberIds(requireActivity(first).members)).toEqual(['r1'])
      const second = requireLayout(layouts, 'm2')
      expect(second.footer).toBe(true)
      expect(memberIds(requireActivity(second).members)).toEqual(['r2'])
    },
  },
  {
    name: 'restores the footer on the last step of a turn ending at a user boundary',
    messages: [
      assistant([tool('r1', 'read')], { id: 'm1', finish: 'tool-calls' }),
      userMessage(),
    ],
    check: (layouts) => {
      expect(requireLayout(layouts, 'm1').footer).toBe(true)
    },
  },
  {
    name: 'moves the footer to the visible step when a trailing step has empty content',
    messages: [
      assistant([tool('r1', 'read')], { id: 'm1', finish: 'tool-calls' }),
      assistant([], { id: 'm2', finish: 'stop' }),
    ],
    check: (layouts) => {
      expect(requireLayout(layouts, 'm1').footer).toBe(true)
      expect(requireLayout(layouts, 'm2').footer).toBe(false)
    },
  },
  {
    name: 'moves the footer to the visible step when a trailing step has only hidden reasoning',
    messages: [
      assistant([tool('r1', 'read')], { id: 'm1', finish: 'tool-calls' }),
      assistant([reasoning('hidden thought')], { id: 'm2', finish: 'stop' }),
    ],
    options: { showReasoning: false },
    check: (layouts) => {
      expect(requireLayout(layouts, 'm1').footer).toBe(true)
      expect(requireLayout(layouts, 'm2').footer).toBe(false)
    },
  },
  {
    name: 'restores the footer on a trailing tool-calls step when the session is idle',
    messages: [
      assistant([tool('r1', 'read')], { id: 'm1', finish: 'tool-calls' }),
    ],
    options: { sessionBusy: false },
    check: (layouts) => {
      expect(requireLayout(layouts, 'm1').footer).toBe(true)
    },
  },
  {
    name: 'keeps the footer hidden on a trailing tool-calls step while the session is busy',
    messages: [
      assistant([tool('r1', 'read')], { id: 'm1', finish: 'tool-calls' }),
    ],
    options: { sessionBusy: true },
    check: (layouts) => {
      expect(requireLayout(layouts, 'm1').footer).toBe(false)
    },
  },
  {
    name: 'marks an activity live while a running tool is still active',
    messages: [assistant([tool('r1', 'read', 'running')], { id: 'm1', finish: 'tool-calls' })],
    check: (layouts) => {
      expect(requireActivity(requireLayout(layouts, 'm1')).live).toBe(true)
    },
  },
  {
    name: 'marks an activity live while a tool is still streaming',
    messages: [assistant([streamingTool('r1', 'read')], { id: 'm1', finish: 'tool-calls' })],
    check: (layouts) => {
      expect(requireActivity(requireLayout(layouts, 'm1')).live).toBe(true)
    },
  },
  {
    name: 'marks the final open activity live while the session is busy',
    messages: [
      assistant([tool('r1', 'read')], { id: 'm1', finish: 'tool-calls' }),
      assistant([tool('sh1', 'shell')], { id: 'm2', finish: 'tool-calls' }),
    ],
    options: { sessionBusy: true },
    check: (layouts) => {
      expect(requireActivity(requireLayout(layouts, 'm1')).live).toBe(true)
    },
  },
  {
    name: 'does not keep a closed activity live while the session is busy',
    messages: [
      assistant([tool('r1', 'read')], { id: 'm1', finish: 'tool-calls' }),
      assistant([text('done')], { id: 'm2', finish: 'stop' }),
    ],
    options: { sessionBusy: true },
    check: (layouts) => {
      expect(requireActivity(requireLayout(layouts, 'm1')).live).toBe(false)
    },
  },
]

interface CollectedParts {
  partItems: Array<SessionMessageAssistant['content'][number]>
  activityParts: Array<SessionMessageAssistant['content'][number]>
  explorationParts: Array<SessionMessageAssistant['content'][number]>
  all: Array<SessionMessageAssistant['content'][number]>
}

function collectParts(layouts: ReadonlyMap<string, AssistantLayout>): CollectedParts {
  const partItems: CollectedParts['partItems'] = []
  const activityParts: CollectedParts['activityParts'] = []
  const explorationParts: CollectedParts['explorationParts'] = []
  for (const layout of layouts.values()) {
    for (const item of layout.items) {
      if (item.type === 'part') {
        partItems.push(item.part)
      } else if (item.type === 'exploration') {
        item.members.forEach((member) => explorationParts.push(member.part))
      } else {
        item.members.forEach((member) => {
          if (member.type !== 'files') activityParts.push(member.part)
        })
      }
    }
  }
  return {
    partItems,
    activityParts,
    explorationParts,
    all: [...partItems, ...explorationParts, ...activityParts],
  }
}

function assertLowInvariants(testCase: (typeof lowCases)[number]) {
  const options = { ...lowOptions, ...testCase.options }
  const layouts = buildTranscriptLayouts(testCase.messages, options)
  const collected = collectParts(layouts)
  const visibleTools: SessionMessageAssistantTool[] = []
  const visibleReasoning: Array<Extract<SessionMessageAssistant['content'][number], { type: 'reasoning' }>> = []
  const hiddenParts: Array<SessionMessageAssistant['content'][number]> = []
  const visibleText: Array<Extract<SessionMessageAssistant['content'][number], { type: 'text' }>> = []

  for (const message of testCase.messages) {
    if (message.type !== 'assistant') continue
    for (const part of message.content) {
      if (part.type === 'tool') {
        visibleTools.push(part)
      } else if (part.type === 'reasoning') {
        if (options.showReasoning && part.text.trim().length > 0) visibleReasoning.push(part)
        else hiddenParts.push(part)
      } else if (part.type === 'text') {
        if (part.text.trim().length > 0) visibleText.push(part)
        else hiddenParts.push(part)
      }
    }
  }

  for (const part of [...visibleTools, ...visibleReasoning]) {
    expect(collected.all.filter((candidate) => candidate === part)).toHaveLength(1)
  }
  hiddenParts.forEach((part) => {
    expect(collected.all).not.toContain(part)
  })

  const activityTools = collected.activityParts.filter(
    (part): part is SessionMessageAssistantTool => part.type === 'tool',
  )
  expect(activityTools.filter((part) => part.name === 'question')).toHaveLength(0)
  expect(activityTools.filter(hasToolRenderableImages)).toHaveLength(0)
  expect(activityTools.filter((part) => readShowArtifactCall(part) !== undefined)).toHaveLength(0)

  visibleText.forEach((part) => {
    expect(collected.partItems).toContain(part)
    expect(collected.activityParts).not.toContain(part)
  })

  const forbiddenTools = visibleTools.filter(
    (part) =>
      part.name === 'question' ||
      hasToolRenderableImages(part) ||
      readShowArtifactCall(part) !== undefined,
  )
  forbiddenTools.forEach((part) => {
    expect(collected.partItems).toContain(part)
    expect(collected.activityParts).not.toContain(part)
  })

  for (const message of testCase.messages) {
    if (message.type !== 'assistant') continue
    const layout = requireLayout(layouts, message.id)
    if (isStandaloneSubAgentMessage(message)) {
      const memberIDs = new Set(
        layout.items.flatMap((item) =>
          item.type === 'activity' ? item.members.map((member) => member.messageID) : [],
        ),
      )
      expect(memberIDs.has(message.id)).toBe(false)
      message.content.forEach((part) => {
        expect(collected.partItems).toContain(part)
        expect(collected.activityParts).not.toContain(part)
      })
    }
    if (message.error !== undefined || message.retry !== undefined) {
      expect(layout.footer).toBe(true)
    }
  }
}

describe('buildTranscriptLayouts low verbosity', () => {
  it.each(lowCases)('$name', ({ messages, options, check }) => {
    const layouts = buildTranscriptLayouts(messages, { ...lowOptions, ...options })
    check(layouts)
  })

  it.each(lowCases)('conserves every visible tool and reasoning part: $name', (testCase) => {
    assertLowInvariants(testCase)
  })

  it('renders every part individually at low when grouping is disabled', () => {
    const message = assistant([tool('r1', 'read'), tool('r2', 'read')], { id: 'm1', finish: 'tool-calls' })
    const layout = buildTranscriptLayouts([message], { ...lowOptions, grouping: false }).get('m1')
    expect(layout?.items.map((item) => item.type)).toEqual(['part', 'part'])
    expect(layout?.footer).toBe(true)
    expect(layout?.fileChanges).toBe(true)
  })

  it('renders every part individually at low in simple chat mode', () => {
    const message = assistant([tool('r1', 'read'), tool('r2', 'read')], { id: 'm1', finish: 'tool-calls' })
    const layout = buildTranscriptLayouts([message], { ...lowOptions, simpleChatMode: true }).get('m1')
    expect(layout?.items.map((item) => item.type)).toEqual(['part', 'part'])
    expect(layout?.footer).toBe(true)
    expect(layout?.fileChanges).toBe(false)
  })

  it('reuses the identical low layout when the owner and absorbed steps are unchanged', () => {
    const messages = [
      assistant([tool('r1', 'read')], { id: 'm1', finish: 'tool-calls' }),
      assistant([tool('sh1', 'shell')], { id: 'm2', finish: 'tool-calls' }),
    ]
    const first = buildTranscriptLayouts(messages, lowOptions)
    const second = buildTranscriptLayouts(messages, lowOptions, first)
    expect(second.get('m1')).toBe(first.get('m1'))
    expect(second.get('m2')).toBe(first.get('m2'))
  })

  it('rebuilds the owner layout when an absorbed step changes', () => {
    const owner = assistant([tool('r1', 'read')], { id: 'm1', finish: 'tool-calls' })
    const firstMessages = [owner, assistant([tool('sh1', 'shell')], { id: 'm2', finish: 'tool-calls' })]
    const first = buildTranscriptLayouts(firstMessages, lowOptions)
    const changed = assistant([tool('sh2', 'shell')], { id: 'm2', finish: 'tool-calls' })
    const second = buildTranscriptLayouts([owner, changed], lowOptions, first)
    expect(second.get('m1')).not.toBe(first.get('m1'))
    expect(memberIds(requireActivity(requireLayout(second, 'm1')).members)).toEqual(['r1', 'sh2'])
  })

  it('reuses historical layouts by reference when session busy toggles', () => {
    const messages = [
      assistant([tool('r1', 'read')], { id: 'm1', finish: 'tool-calls' }),
      assistant([text('done')], { id: 'm2', finish: 'stop' }),
    ]
    const idle = buildTranscriptLayouts(messages, { ...lowOptions, sessionBusy: false })
    const busy = buildTranscriptLayouts(messages, { ...lowOptions, sessionBusy: true }, idle)
    expect(busy.get('m1')).toBe(idle.get('m1'))
    expect(busy.get('m2')).toBe(idle.get('m2'))
    const idleAgain = buildTranscriptLayouts(messages, { ...lowOptions, sessionBusy: false }, busy)
    expect(idleAgain.get('m1')).toBe(idle.get('m1'))
    expect(idleAgain.get('m2')).toBe(idle.get('m2'))
  })

  it('keeps the footer off while busy tool steps stream and shows it once on visible streaming text', () => {
    const m1 = assistant([tool('r1', 'read')], { id: 'm1', finish: 'tool-calls' })
    const m2 = assistant([], { id: 'm2', finish: undefined, time: { created: 2 } })
    const m2Tool = assistant([streamingTool('sh1', 'shell')], { id: 'm2', finish: undefined, time: { created: 2 } })
    const m3 = assistant([text('Working')], { id: 'm3', finish: undefined, time: { created: 3 } })
    const busy = { ...lowOptions, sessionBusy: true }

    const afterToolStep = buildTranscriptLayouts([m1], busy)
    expect(requireLayout(afterToolStep, 'm1').footer).toBe(false)

    const afterEmptyStep = buildTranscriptLayouts([m1, m2], busy, afterToolStep)
    expect(requireLayout(afterEmptyStep, 'm1').footer).toBe(false)
    expect(requireLayout(afterEmptyStep, 'm2').footer).toBe(false)

    const afterStreamingTool = buildTranscriptLayouts([m1, m2Tool], busy, afterEmptyStep)
    expect(requireLayout(afterStreamingTool, 'm1').footer).toBe(false)
    expect(requireLayout(afterStreamingTool, 'm2').footer).toBe(false)

    const afterText = buildTranscriptLayouts([m1, m2Tool, m3], busy, afterStreamingTool)
    expect(requireLayout(afterText, 'm1').footer).toBe(false)
    expect(requireLayout(afterText, 'm2').footer).toBe(false)
    expect(requireLayout(afterText, 'm3').footer).toBe(true)
  })
})

describe('activityLabel', () => {
  const toolMember = (id: string, name: string, status: 'completed' | 'running' | 'streaming' | 'error' = 'completed'): ActivityMember => ({
    type: 'tool',
    messageID: 'm1',
    part:
      status === 'error'
        ? failedTool(id, name)
        : status === 'running'
          ? tool(id, name, 'running')
          : status === 'streaming'
            ? streamingTool(id, name)
            : tool(id, name),
  })
  const reasoningMember = (text: string): ActivityMember => ({
    type: 'reasoning',
    messageID: 'm1',
    part: { type: 'reasoning', text },
  })

  it('counts categories in the fixed order', () => {
    expect(
      activityLabel(
        [
          reasoningMember('plan'),
          toolMember('a', 'read'),
          toolMember('b', 'shell'),
          toolMember('c', 'edit'),
          toolMember('d', 'grep'),
          toolMember('e', 'webfetch'),
          toolMember('f', 'execute'),
        ],
        false,
      ),
    ).toBe('1 command, 1 edit, 1 thought, 1 read, 1 search, 1 fetch, 1 tool')
  })

  it('pluralizes categories and counts failed tools', () => {
    expect(
      activityLabel(
        [
          toolMember('a', 'shell'),
          toolMember('b', 'bash'),
          toolMember('c', 'shell'),
          toolMember('d', 'edit'),
          reasoningMember('one'),
          reasoningMember('two'),
          toolMember('e', 'grep'),
          toolMember('f', 'glob'),
          toolMember('g', 'webfetch'),
          toolMember('h', 'read', 'error'),
        ],
        false,
      ),
    ).toBe('3 commands, 1 edit, 2 thoughts, 1 read, 2 searches, 1 fetch, 1 failed')
  })

  it('ignores files members in counts and failures', () => {
    expect(
      activityLabel(
        [toolMember('a', 'read', 'error'), { type: 'files', messageID: 'm1', files: ['/a.ts'] }],
        false,
      ),
    ).toBe('1 read, 1 failed')
  })

  it('prefixes a live reasoning activity', () => {
    expect(activityLabel([reasoningMember('thinking')], true)).toBe('Thinking…')
  })

  it('prefixes live running and streaming tools with their nouns', () => {
    expect(activityLabel([toolMember('a', 'shell', 'running')], true)).toBe('Running command…')
    expect(activityLabel([toolMember('a', 'read', 'streaming')], true)).toBe('Preparing read…')
    expect(activityLabel([toolMember('a', 'execute', 'running')], true)).toBe('Running execute…')
  })

  it('joins live activity to counts when there is more than one member', () => {
    expect(
      activityLabel(
        [
          toolMember('a', 'edit'),
          reasoningMember('plan'),
          toolMember('b', 'shell', 'running'),
        ],
        true,
      ),
    ).toBe('Running command… · 1 command, 1 edit, 1 thought')
  })

  it('shows only counts when the last member has finished', () => {
    expect(activityLabel([toolMember('a', 'shell'), toolMember('b', 'read')], true)).toBe('1 command, 1 read')
    expect(
      activityLabel(
        [toolMember('a', 'read'), { type: 'files', messageID: 'm1', files: ['/a.ts'] }],
        true,
      ),
    ).toBe('1 read')
  })
})

describe('activityFailureCount', () => {
  it('counts only failed tool members', () => {
    const members: ActivityMember[] = [
      { type: 'tool', messageID: 'm1', part: tool('a', 'read') },
      { type: 'tool', messageID: 'm1', part: failedTool('b', 'read') },
      { type: 'reasoning', messageID: 'm1', part: { type: 'reasoning', text: 'plan' } },
      { type: 'files', messageID: 'm1', files: ['/a.ts'] },
    ]
    expect(activityFailureCount(members)).toBe(1)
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
